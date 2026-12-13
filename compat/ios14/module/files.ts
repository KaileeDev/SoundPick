import native from './native';
import { fromByteArray, toByteArray } from 'base64-js';
// SDK 51's Asset and other Expo packages still consume the original async API.
export * from 'expo-file-system/build/FileSystem';

type Part = string | { uri: string };
function uri(parts: Part[]) {
  if (!parts.length) throw new Error('缺少文件路径');
  let result = typeof parts[0] === 'string' ? parts[0] : parts[0].uri;
  if (!result.startsWith('file://')) throw new Error('文件路径必须使用 file://');
  for (const part of parts.slice(1)) {
    const name = typeof part === 'string' ? part : part.uri;
    result = new URL(name.split('/').map(encodeURIComponent).join('/'), result.replace(/\/?$/, '/')).toString();
  }
  return result;
}

class Entry {
  uri: string;
  constructor(...parts: Part[]) { this.uri = uri(parts); }
  get exists(): boolean { return native.fileInfo(this.uri).exists; }
  get size(): number { return native.fileInfo(this.uri).size || 0; }
  get name(): string { return decodeURIComponent(this.uri.replace(/\/$/, '').split('/').pop() || ''); }
  delete() { native.deleteFile(this.uri); }
}
export class File extends Entry {
  write(content: string | Uint8Array | ArrayBuffer) {
    if (typeof content === 'string') native.writeText(this.uri, content);
    else native.writeBase64(this.uri, fromByteArray(content instanceof Uint8Array ? content : new Uint8Array(content)));
  }
  async digest(algorithm: 'SHA-256'): Promise<string> {
    if (algorithm !== 'SHA-256') throw new Error('不支持的文件摘要算法');
    return native.fileSHA256(this.uri);
  }
  async text(): Promise<string> { return native.readText(this.uri); }
  async bytes(): Promise<Uint8Array> { return toByteArray(native.readBase64(this.uri)); }
  move(target: File) { native.moveFile(this.uri, target.uri); this.uri = target.uri; }
}
export class Directory extends Entry {
  create(options: { intermediates?: boolean; idempotent?: boolean } = {}) {
    native.createDirectory(this.uri, !!options.intermediates, !!options.idempotent);
  }
  list(): (File | Directory)[] {
    return native.listDirectory(this.uri).map((item: { uri: string; directory: boolean }) => item.directory ? new Directory(item.uri) : new File(item.uri));
  }
}
export const Paths = {
  document: new Directory(native.documentDirectory),
  cache: new Directory(native.cacheDirectory),
  get availableDiskSpace(): number { return native.availableSpace(); },
};
