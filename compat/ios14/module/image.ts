import { manipulateAsync } from 'expo-image-manipulator/build/ImageManipulator';
import { SaveFormat } from 'expo-image-manipulator/build/ImageManipulator.types';
import native from './native';
export { manipulateAsync } from 'expo-image-manipulator/build/ImageManipulator';
export { SaveFormat } from 'expo-image-manipulator/build/ImageManipulator.types';

// Preserve the modern context lifecycle while calling SDK 51's native image operations.
class ImageContext {
  private operations: any[] = [];
  private disposed = false;
  constructor(private source: string) {}
  reset() { this.assertLive(); this.operations = []; return this; }
  crop(value: { originX: number; originY: number; width: number; height: number }) { this.assertLive(); this.operations.push({ crop: value }); return this; }
  resize(value: { width?: number; height?: number }) { this.assertLive(); this.operations.push({ resize: value }); return this; }
  private assertLive() { if (this.disposed) throw new Error('图像操作已释放'); }
  async renderAsync() {
    this.assertLive();
    const image = await manipulateAsync(this.source, this.operations, { format: SaveFormat.PNG });
    let disposed = false;
    const savedFiles: string[] = [];
    return {
      width: image.width, height: image.height,
      async saveAsync(options: { format?: SaveFormat; compress?: number; base64?: boolean }) {
        if (disposed) throw new Error('图像已释放');
        const saved = await manipulateAsync(image.uri, [], options);
        savedFiles.push(saved.uri);
        return saved;
      },
      release() { if (!disposed) { disposed = true; [image.uri, ...savedFiles].forEach(uri => native.deleteFile(uri)); } },
    };
  }
  release() { this.disposed = true; this.operations = []; }
}
export const ImageManipulator = { manipulate: (source: string) => new ImageContext(source) };
