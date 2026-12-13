/// <reference types="vite/client" />

declare module '*.css';
declare module '*.svg';
declare module 'pinyin-match' {
  const PinyinMatch: {
    match(input: string, keys: string): [number, number] | false;
  };
  export default PinyinMatch;
}
declare module 'react-file-icon' {
  import type { ComponentType } from 'react';
  export const FileIcon: ComponentType<Record<string, any>>;
  export const defaultStyles: Record<string, Record<string, any>>;
}

interface Navigator {
  userAgentData?: {
    platform?: string;
  };
}

interface Window {
  __QOLLECT_STORE__?: any;
  __TAURI__?: any;
  __TAURI_INTERNALS__?: any;
}
