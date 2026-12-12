const { IOSConfig, withDangerousMod, withInfoPlist, withPodfile, withXcodeProject } = require('@expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

async function patchSource(filename, before, after) {
  const source = await fs.readFile(filename, 'utf8');
  if (source.includes(before)) await fs.writeFile(filename, source.replace(before, after));
  else if (!source.includes(after)) throw new Error(`Review the Mac Catalyst compatibility patch for ${filename}.`);
}

module.exports = config => {
  if (process.env.SOUNDPICK_MAC_CATALYST !== '1') return config;

  config = withDangerousMod(config, ['ios', async config => {
    const { projectRoot, platformProjectRoot, projectName } = config.modRequest;
    const modules = path.join(projectRoot, 'node_modules');
    await fs.copyFile(path.join(__dirname, 'mac', 'SceneDelegate.swift'), path.join(platformProjectRoot, projectName, 'SceneDelegate.swift'));
    await fs.cp(path.join(__dirname, 'mac', 'module'), path.join(projectRoot, 'modules', 'soundpick-mac'), { recursive: true });
    const reanimated = path.join(modules, 'react-native-reanimated');
    if (require(path.join(reanimated, 'package.json')).version === '4.7.1') {
      // Backport Reanimated #10907 in the isolated Mac build directory.
      await patchSource(path.join(reanimated, 'apple/reanimated/apple/REAReducedMotion.h'),
        '#import <UIKit/UIAccessibility.h>\n#endif\n\n#if __has_include(<AppKit/AppKit.h>)',
        '#import <UIKit/UIAccessibility.h>\n#else');
    }
    const expoCore = path.join(modules, 'expo-modules-core');
    if (require(path.join(expoCore, 'package.json')).version === '58.0.28') {
      // Swift 6.4.2 crashes during SIL generation for a cast in a consuming pattern.
      await patchSource(path.join(expoCore, 'ios/Core/Functions/AsyncFunctionDefinition.swift'),
        'case .failure(let error as any Error):\n          promise.reject(error)',
        'case .failure(let error):\n          promise.reject(error as any Error)');
    }
    return config;
  }]);

  config = withXcodeProject(config, config => {
    const project = config.modResults;
    const { target } = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName: config.modRequest.projectName });
    const configurations = IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, target.buildConfigurationList);
    for (const [, configuration] of configurations) {
      const settings = configuration.buildSettings;
      settings.SUPPORTS_MACCATALYST = 'YES';
      settings.SUPPORTS_MAC_DESIGNED_FOR_IPHONE_IPAD = 'NO';
      settings.SUPPORTED_PLATFORMS = '"iphoneos iphonesimulator macosx"';
      settings.DERIVE_MACCATALYST_PRODUCT_BUNDLE_IDENTIFIER = 'NO';
      settings['"PRODUCT_BUNDLE_IDENTIFIER[sdk=macosx*]"'] = '"app.yinxinle.music.mac"';
      settings['"TARGETED_DEVICE_FAMILY[sdk=macosx*]"'] = '6';
    }
    return config;
  });

  config = withPodfile(config, config => {
    const before = ':mac_catalyst_enabled => false';
    const after = ':mac_catalyst_enabled => true';
    const { contents } = config.modResults;
    if (contents.includes(before)) config.modResults.contents = contents.replace(before, after);
    else if (!contents.includes(after)) throw new Error('Expo Podfile changed its Mac Catalyst build setting.');
    return config;
  });

  return withInfoPlist(config, config => {
    config.modResults.CFBundleName = config.name;
    config.modResults.LSApplicationCategoryType = 'public.app-category.music';
    return config;
  });
};
