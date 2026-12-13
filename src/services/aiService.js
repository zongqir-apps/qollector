import { invoke } from '@tauri-apps/api/core';
import { getTags } from '../utils/tagHelpers.js';
import {
  mergeAiNamingIntoMetadata,
  mergeAiRetrievalIntoMetadata,
} from '../utils/filenameNaming.js';

const toTaggedAITags = (aiTags) => (
  (aiTags || []).map((tag) => `AI:${tag}`)
);

const buildItemUpdateFromAIResult = (item, aiTags, codeLanguage, aiTitle, aiQueries = []) => {
  const existingTags = getTags(item.tags);
  const taggedAI = toTaggedAITags(aiTags);
  const mergedTags = [...existingTags];

  for (const tag of taggedAI) {
    if (!mergedTags.includes(tag)) {
      mergedTags.push(tag);
    }
  }

  const tagsChanged = mergedTags.length !== existingTags.length;
  const nextCodeLanguage = codeLanguage || item.code_language || null;
  const currentCodeLanguage = item.code_language || null;
  const codeLanguageChanged = nextCodeLanguage !== currentCodeLanguage;

  let nextMetadata = item.metadata || null;
  if (aiTitle) {
    const candidate = mergeAiNamingIntoMetadata(nextMetadata, aiTitle);
    if (candidate) nextMetadata = candidate;
  }
  if (aiTitle || (Array.isArray(aiQueries) && aiQueries.length > 0)) {
    const candidate = mergeAiRetrievalIntoMetadata(nextMetadata, {
      summary: aiTitle,
      queries: aiQueries,
    });
    if (candidate) nextMetadata = candidate;
  }
  const metadataChanged = nextMetadata !== (item.metadata || null);

  if (!tagsChanged && !codeLanguageChanged && !metadataChanged) {
    return null;
  }

  return {
    updatedItem: {
      ...item,
      tags: tagsChanged ? JSON.stringify(mergedTags) : item.tags,
      code_language: nextCodeLanguage,
      metadata: nextMetadata,
      updated_at: Math.floor(Date.now() / 1000),
    },
    mergedTags,
    tagsChanged,
  };
};

const fetchLatestItemForMerge = async (itemId) => {
  if (!itemId) return null;
  const fresh = await invoke('get_item_by_id', { id: itemId });
  return fresh?.id ? fresh : null;
};

export const generateAITagsForItem = async (item) => {
  if (!item?.id || !item.content) return null;

  const [aiTags, codeLanguage, aiTitle, aiQueries] = await invoke('generate_ai_tags', { content: item.content });
  // Re-fetch authoritative item after the slow LLM request so concurrent user edits
  // (notes, tags, favorites, pins, metadata) or deletions are never clobbered.
  const latestItem = await fetchLatestItemForMerge(item.id);
  if (!latestItem) return null;

  const updateResult = buildItemUpdateFromAIResult(latestItem, aiTags, codeLanguage, aiTitle, aiQueries);
  if (!updateResult) return null;

  await invoke('update_item', { item: updateResult.updatedItem });
  return {
    mergedTags: updateResult.tagsChanged ? updateResult.mergedTags : null,
    updatedItem: updateResult.updatedItem,
  };
};
