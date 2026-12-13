import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requestedTarget = process.env.YINXINLE_LEGACY_BUILD_DIR || await mkdtemp('/tmp/yinxinle-ios14-');
await mkdir(requestedTarget, { recursive: true });
const target = await realpath(requestedTarget);
const excluded = new Set(['node_modules', 'ios', 'android', 'dist', '.expo', 'test-results', 'playwright-report', 'tests']);
await cp(path.join(root, 'mobile'), target, { recursive: true, filter: p => !path.relative(path.join(root, 'mobile'), p).split(path.sep).some(part => excluded.has(part)) });
await cp(path.join(root, 'compat/ios14/module'), path.join(target, 'modules/yinxinle-legacy'), { recursive: true });
await cp(path.join(root, 'mobile/plugins/SoundPickInterruption.swift'), path.join(target, 'modules/yinxinle-legacy/ios/SoundPickInterruption.swift'));
const manifest = JSON.parse(await readFile(path.join(root, 'compat/ios14/package.json'), 'utf8'));
await writeFile(path.join(target, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
// The modern application's lockfile describes a different native runtime.
const { rm } = await import('node:fs/promises');
await rm(path.join(target, 'package-lock.json'), { force: true });
await cp(path.join(root, 'compat/ios14/package-lock.json'), path.join(target, 'package-lock.json'));
let config = JSON.parse(await readFile(path.join(target, 'app.json'), 'utf8'));
// SDK 51 expects flat iOS plist values; SDK 58 supports per-platform locales.
// Resolve the shared name translations without introducing nested string values.
if (config.expo.locales) {
 for (const [language, value] of Object.entries(config.expo.locales)) {
  const locale = typeof value === 'string' ? JSON.parse(await readFile(path.join(target, value), 'utf8')) : value;
  config.expo.locales[language] = locale.ios || locale;
 }
}
config.expo.plugins = config.expo.plugins.filter(p => !['expo-audio', 'expo-sharing', './plugins/with-apple-interruption.cjs'].includes(typeof p === 'string' ? p : p[0]));
config.expo.plugins.push(['expo-build-properties', { ios: { deploymentTarget: '14.0' } }]);
config.expo.ios.infoPlist.UIBackgroundModes = ['audio'];
config.expo.ios.infoPlist.UIApplicationSceneManifest = {
 UIApplicationSupportsMultipleScenes: false,
 UISceneConfigurations: { UIWindowSceneSessionRoleApplication: [{ UISceneConfigurationName: 'Default', UISceneDelegateClassName: 'YinxinleLegacySceneDelegate' }] },
};
config.expo.newArchEnabled = false;
config.expo.extra = { ...config.expo.extra, legacyUpdate: true };
await writeFile(path.join(target, 'app.json'), JSON.stringify(config, null, 2) + '\n');
await writeFile(path.join(target, 'index.ts'), "import 'yinxinle-legacy/polyfills';\nimport 'react-native-gesture-handler';\nimport 'expo-router/entry';\n");
await writeFile(path.join(target, 'babel.config.cjs'), "module.exports = api => { api.cache(true); return { presets: ['babel-preset-expo'], plugins: ['react-native-reanimated/plugin'] }; };\n");
await writeFile(path.join(target, 'metro.config.cjs'), `const path = require('node:path');
const {getDefaultConfig} = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const aliases = {'expo-audio':'audio.ts','expo-file-system':'files.ts','expo-image-manipulator':'image.ts','expo-router/js-tabs':'tabs.tsx'};
config.resolver.resolveRequest = (ctx, name, platform) => aliases[name] ? {type:'sourceFile',filePath:path.join(__dirname,'modules/yinxinle-legacy',aliases[name])} : ctx.resolveRequest(ctx,name,platform);
module.exports = config;
`);
async function patch(file, before, after) {
 const p = path.join(target, file), text = await readFile(p, 'utf8');
 if (!text.includes(before)) throw new Error(`Compatibility patch no longer matches ${file}`);
 await writeFile(p, text.replace(before, after));
}
await patch('src/lib/update-download.ts', "'expo-file-system/legacy'", "'expo-file-system/build/FileSystem'");
await patch('src/app/_layout.tsx', "import { router, ThemeProvider as RouterThemeProvider, DefaultTheme } from 'expo-router';", "import { router } from 'expo-router';\nimport { ThemeProvider as RouterThemeProvider, DefaultTheme } from '@react-navigation/native';");
await patch('src/app/_layout.tsx', 'tabBar={props =>', 'tabBar={(props: BottomTabBarProps) =>');
// On RN 0.74 the offline tabs can lose onPress after an in-place rotation.
// Keep the modal and list mounted across rotation. Use native tap recognition
// only for these tabs, with equal-width containers and the same accessibility props.
const offlineManager = 'src/components/OfflineManager.tsx';
await patch(offlineManager, "import { ActivityIndicator, FlatList, Modal, Platform, Pressable, View } from 'react-native';",
  "import { ActivityIndicator, FlatList, Modal, Platform, View } from 'react-native';\nimport { TouchableOpacity } from 'react-native-gesture-handler';");
await patch(offlineManager, '<Pressable key={item.id} accessibilityRole="tab"',
  '<TouchableOpacity key={item.id} containerStyle={{ flex: 1, minHeight: 48 }} accessibilityRole="tab"');
// The touchable has an outer button and an inner content view. Only the
// outer button divides row width. Leave the inner height intrinsic for large text.
await patch(offlineManager, 'onPress={() => offline.show(item.id)} style={{ flex: 1, minHeight: 48,',
  'onPress={() => offline.show(item.id)} style={{ minHeight: 48,');
await patch(offlineManager, '{item.title}</Label></Pressable>', '{item.title}</Label></TouchableOpacity>');
await patch('src/lib/audio-files.ts', 'Uint8Array<ArrayBuffer>', 'Uint8Array');
{
 const p = path.join(target, 'src/lib/source-http.ts');
 let text = await readFile(p, 'utf8');
 text = text.replaceAll('Object.fromEntries(new Headers(init.headers).entries())', 'legacyHeaders(new Headers(init.headers))').replaceAll('Object.fromEntries(response.headers.entries())', 'legacyHeaders(response.headers)');
 text += '\nfunction legacyHeaders(headers: Headers) { const result: Record<string, string> = {}; headers.forEach((value: string, key: string) => { result[key] = value; }); return result; }\n';
 await writeFile(p, text);
}
// RN 0.74 native cells do not expose the web focus-capture callback.
// Keep the cover stacking and scrolling behavior, omitting only that web prop.
for (const file of ['src/components/AlbumBrowser.tsx', 'src/components/player/PlayerAlbums.tsx']) {
 await patch(file, 'children, onLayout, onFocusCapture }', 'children, onLayout }');
 await patch(file, "; onFocusCapture?: React.ComponentProps<typeof View>['onFocusCapture']", '');
 await patch(file, ' onFocusCapture={onFocusCapture}', '');
}
// This callback is web-only and absent from SDK 51 native ScrollView types.
await patch('src/components/HorizontalShelf.tsx', 'scroll.current?.getNativeScrollRef()', '(scroll.current as unknown as { getNativeScrollRef?: () => unknown } | null)?.getNativeScrollRef?.()');
// A released queue must not remain playable through an old native lock-screen item.
// A normal cancellation (route loss or sleep timer) must retain its item and
// measured position for manual resume. Only detach a released song/queue.
{
 const p = path.join(target, 'src/state/PlayerContext.tsx');
 const text = await readFile(p, 'utf8');
 const release = "cancel(); loadedId.current = ''; setLoadedTrackId('');";
 if (text.split(release).length !== 5) throw new Error('Review all four queue and file release paths');
 await writeFile(p, text.replaceAll(release,
   "cancel(); player.setActiveForLockScreen(false); player.replace(null); loadedId.current = ''; setLoadedTrackId('');"));
}
await patch('src/state/OfflineContext.tsx', "import { fetch as expoFetch } from 'expo/fetch';", "import { receiveLegacyAudio } from 'yinxinle-legacy/download';");
await patch('src/state/OfflineContext.tsx', "{ AudioInventoryEntry }", "{ AudioInventoryEntry, audioSignature }");
await patch('src/state/OfflineContext.tsx', "import { receiveAudio } from '../lib/audio-transfer';", "import { downloadableURL } from '../lib/audio-transfer';");
await patch('src/state/OfflineContext.tsx', "transfer: (url, signal, onProgress) => receiveAudio(url, { signal, onProgress, fetchImpl: Platform.OS === 'web' ? fetch : expoFetch as typeof fetch, preview: Platform.OS === 'web' && process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(window.location.hostname) }),", "transfer: async (url, signal, onProgress) => { const result = await receiveLegacyAudio(downloadableURL(url), { signal, onProgress }); if (!audioSignature(result.bytes)) throw new Error('文件不是可识别的音频，未保存离线副本。'); return result; },");
const tsconfig = { extends: 'expo/tsconfig.base', compilerOptions: { strict: true, paths: { 'expo-audio':['./modules/yinxinle-legacy/audio'], 'expo-file-system':['./modules/yinxinle-legacy/files'], 'expo-image-manipulator':['./modules/yinxinle-legacy/image'], 'expo-router/js-tabs':['./modules/yinxinle-legacy/tabs'] } }, include: ['src/**/*','index.ts','modules/**/*'], exclude: ['node_modules','ios','android','src/**/*.test.ts','src/**/*.android.ts','src/**/*.android.tsx'] };
await writeFile(path.join(target, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2));
await writeFile('/tmp/yinxinle-ios14-build-path', target);
console.log(target);
