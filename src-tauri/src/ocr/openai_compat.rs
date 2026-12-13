use super::{provider::OcrProvider, OcrError, OcrResult};
use crate::ai::validate_ai_base_url;
use crate::http_client::{build_pinned_client_for_url, read_response_text_bounded};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const MAX_OCR_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const MAX_OCR_IMAGE_FILE_BYTES: u64 = 50 * 1024 * 1024;
const OCR_PROMPT: &str = "请识别图片中的所有文字，直接返回文字内容，不要添加任何解释或格式。如果图片中没有文字，返回空字符串。";

/// OpenAI-compatible Vision Language Model (VLM) OCR provider.
/// Shared implementation for DeepSeek, SiliconFlow, and compatible cloud vision endpoints.
pub struct OpenAiCompatVisionOcr {
    api_key: String,
    base_url: String,
    model: String,
    provider_label: &'static str,
    result_provider: &'static str,
}

#[derive(Debug, Serialize)]
struct ImageContent {
    #[serde(rename = "type")]
    content_type: &'static str,
    image_url: ImageUrl,
}

#[derive(Debug, Serialize)]
struct ImageUrl {
    url: String,
}

#[derive(Debug, Serialize)]
struct TextContent {
    #[serde(rename = "type")]
    content_type: &'static str,
    text: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
enum MessageContent {
    Text(TextContent),
    Image(ImageContent),
}

#[derive(Debug, Serialize)]
struct Message {
    role: &'static str,
    content: Vec<MessageContent>,
}

#[derive(Debug, Serialize)]
struct OcrRequest {
    model: String,
    messages: Vec<Message>,
    max_tokens: u32,
    temperature: f32,
}

#[derive(Debug, Deserialize)]
struct OcrResponse {
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize)]
struct Choice {
    message: ResponseMessage,
}

#[derive(Debug, Deserialize)]
struct ResponseMessage {
    #[serde(default)]
    content: Option<String>,
}

impl OpenAiCompatVisionOcr {
    pub fn new(
        api_key: String,
        base_url: String,
        model: String,
        provider_label: &'static str,
        result_provider: &'static str,
    ) -> Result<Self, OcrError> {
        let validated_base_url = validate_ai_base_url(&base_url)
            .map_err(|e| OcrError::ConfigError(e.to_string()))?;

        Ok(Self {
            api_key,
            base_url: validated_base_url,
            model,
            provider_label,
            result_provider,
        })
    }

    pub fn deepseek(
        api_key: String,
        base_url: Option<String>,
        model: Option<String>,
    ) -> Result<Self, OcrError> {
        let selected_model = model
            .filter(|m| !m.trim().is_empty())
            .unwrap_or_else(|| "deepseek-ai/DeepSeek-VL2".to_string());
        let resolved_url = base_url
            .filter(|u| !u.trim().is_empty())
            .unwrap_or_else(|| "https://api.deepseek.com/v1".to_string());
        Self::new(
            api_key,
            resolved_url,
            selected_model,
            "DeepSeek OCR",
            "DeepSeek",
        )
    }

    pub fn siliconflow(
        api_key: String,
        base_url: Option<String>,
        model: Option<String>,
    ) -> Result<Self, OcrError> {
        let selected_model = model
            .filter(|m| !m.trim().is_empty())
            .unwrap_or_else(|| "Qwen/Qwen3-VL-32B-Instruct".to_string());
        let resolved_url = base_url
            .filter(|u| !u.trim().is_empty())
            .unwrap_or_else(|| "https://api.siliconflow.cn/v1".to_string());
        Self::new(
            api_key,
            resolved_url,
            selected_model,
            "硅基流动 OCR",
            "硅基流动",
        )
    }

    async fn read_image_to_base64(&self, image_path: &str) -> Result<String, OcrError> {
        let metadata = tokio::fs::metadata(image_path).await?;
        if metadata.len() > MAX_OCR_IMAGE_FILE_BYTES {
            return Err(OcrError::ImageError(format!(
                "Image exceeds {}MB OCR size limit",
                MAX_OCR_IMAGE_FILE_BYTES / (1024 * 1024)
            )));
        }
        let image_data = tokio::fs::read(image_path).await?;
        self.bytes_to_base64_async(image_data).await
    }

    async fn bytes_to_base64_async(&self, image_data: Vec<u8>) -> Result<String, OcrError> {
        tokio::task::spawn_blocking(move || super::preprocess_image_for_vlm(&image_data))
            .await
            .map_err(|e| OcrError::ImageError(format!("Image preprocess task failed: {}", e)))?
    }

    async fn call_api(&self, image_base64: String) -> Result<OcrResult, OcrError> {
        let data_url = format!("data:image/jpeg;base64,{}", image_base64);

        let request = OcrRequest {
            model: self.model.clone(),
            messages: vec![Message {
                role: "user",
                content: vec![
                    MessageContent::Text(TextContent {
                        content_type: "text",
                        text: OCR_PROMPT,
                    }),
                    MessageContent::Image(ImageContent {
                        content_type: "image_url",
                        image_url: ImageUrl { url: data_url },
                    }),
                ],
            }],
            max_tokens: 2000,
            temperature: 0.0,
        };

        let url = format!("{}/chat/completions", self.base_url);
        let client = build_pinned_client_for_url(
            &url,
            Duration::from_secs(120),
            Duration::from_secs(15),
            true,
        )
        .await
        .map_err(OcrError::ConfigError)?;

        let response = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", self.api_key))
            .header("Content-Type", "application/json")
            .json(&request)
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    OcrError::ApiError(format!(
                        "{} 识别超时（已等待 120 秒），服务端处理或排队过久: {}",
                        self.provider_label, e
                    ))
                } else {
                    OcrError::RequestError(e)
                }
            })?;

        let status = response.status();
        let body_text = read_response_text_bounded(response, MAX_OCR_RESPONSE_BYTES).await?;

        if !status.is_success() {
            return Err(OcrError::ApiError(format!(
                "{} API error ({}): {}",
                self.result_provider, status, body_text
            )));
        }

        let ocr_response: OcrResponse = serde_json::from_str(&body_text)
            .map_err(|e| OcrError::ApiError(format!("Failed to parse response: {}", e)))?;

        if let Some(choice) = ocr_response.choices.first() {
            let text = choice
                .message
                .content
                .as_deref()
                .unwrap_or("")
                .trim()
                .to_string();
            Ok(OcrResult::new(text, self.result_provider.to_string()))
        } else {
            Err(OcrError::ApiError(format!(
                "No response from {}",
                self.result_provider
            )))
        }
    }
}

#[async_trait]
impl OcrProvider for OpenAiCompatVisionOcr {
    async fn recognize(&self, image_path: &str) -> Result<OcrResult, OcrError> {
        let image_base64 = self.read_image_to_base64(image_path).await?;
        self.call_api(image_base64).await
    }

    async fn recognize_bytes(&self, image_data: &[u8]) -> Result<OcrResult, OcrError> {
        let image_base64 = self.bytes_to_base64_async(image_data.to_vec()).await?;
        self.call_api(image_base64).await
    }

    fn provider_name(&self) -> &str {
        self.provider_label
    }

    async fn is_available(&self) -> bool {
        !self.api_key.trim().is_empty()
    }

    async fn test_connection(&self) -> Result<(), OcrError> {
        if self.api_key.trim().is_empty() {
            return Err(OcrError::ConfigError(format!(
                "{} API key is required",
                self.provider_label
            )));
        }
        let url = format!("{}/models", self.base_url);
        let client = build_pinned_client_for_url(
            &url,
            Duration::from_secs(15),
            Duration::from_secs(10),
            true,
        )
        .await
        .map_err(OcrError::ConfigError)?;
        let resp = client
            .get(&url)
            .header("Authorization", format!("Bearer {}", self.api_key))
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(OcrError::RequestError)?;
        let status = resp.status();
        if !status.is_success() {
            let body = read_response_text_bounded(resp, 32 * 1024)
                .await
                .unwrap_or_default();
            return Err(OcrError::ApiError(format!(
                "{} API error ({}): {}",
                self.result_provider, status, body
            )));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::OpenAiCompatVisionOcr;

    #[test]
    fn siliconflow_and_deepseek_reject_insecure_remote_base_urls() {
        let err = OpenAiCompatVisionOcr::deepseek(
            "sk-test".into(),
            Some("http://evil.example.com/v1".into()),
            None,
        );
        assert!(err.is_err());

        let ok = OpenAiCompatVisionOcr::siliconflow(
            "sk-test".into(),
            Some("https://api.siliconflow.cn/v1/".into()),
            None,
        )
        .expect("https siliconflow endpoint should be accepted");
        assert_eq!(ok.base_url, "https://api.siliconflow.cn/v1");
        assert_eq!(ok.model, "Qwen/Qwen3-VL-32B-Instruct");
    }
}
