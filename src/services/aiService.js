import { invoke } from '@tauri-apps/api/core';
import { getTags } from '../utils/tagHelpers.js';
import { enqueueItemMutation } from '../store/modules/itemMutationHelper.js';
import {
  mergeAiNamingIntoMetadata,
  mergeAiRetrievalIntoMetadata,
} from '../utils/filenameNaming.js';

const toTaggedAITags = (aiTags) => (
  (aiTags || []).map((tag) => `AI:${tag}`)
);

const buildItemUpdateFromAIResult = (item, aiTags, codeLanguage, aiTitle, aiQueries = []) => {
  const existingTags = getTags(item.tags);
  const existingLower = new Set(existingTags.map((tag) => String(tag).trim().toLowerCase()));
  const taggedAI = toTaggedAITags(aiTags);
  const mergedTags = [...existingTags];

  for (const tag of taggedAI) {
    const rawName = tag.slice(3).trim().toLowerCase();
    // Skip re-inserting an AI:<tag> if the exact AI tag or a promoted user tag with the same name already exists.
    if (existingLower.has(tag.toLowerCase()) || (rawName && existingLower.has(rawName))) {
      continue;
    }
    existingLower.add(tag.toLowerCase());
    mergedTags.push(tag);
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

export const generateAITagsForItem = async (item, options = {}) => {
  if (!item?.id || !item.content) return null;
  const isStillAllowed = typeof options?.isStillAllowed === 'function' ? options.isStillAllowed : () => true;

  const [aiTags, codeLanguage, aiTitle, aiQueries] = await invoke('generate_ai_tags', { content: item.content });
  if (!isStillAllowed()) return null;

  // Serialize DB merge & write per itemId so concurrent user edits (notes, tags, favorites) never suffer lost updates.
  return enqueueItemMutation(item.id, async () => {
    if (!isStillAllowed()) return null;
    const latestItem = await fetchLatestItemForMerge(item.id);
    if (!latestItem || !isStillAllowed()) return null;

    const updateResult = buildItemUpdateFromAIResult(latestItem, aiTags, codeLanguage, aiTitle, aiQueries);
    if (!updateResult) return null;

    await invoke('update_item', { item: updateResult.updatedItem });
    return {
      mergedTags: updateResult.tagsChanged ? updateResult.mergedTags : null,
      updatedItem: updateResult.updatedItem,
    };
  });
};
