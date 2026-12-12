Pod::Spec.new do |s|
  s.name = 'YinxinleLegacy'
  s.version = '0.5.0'
  s.summary = 'iOS 14 compatibility services for Yinxinle'
  s.description = 'App-owned file storage, bounded HTTPS transfers and AVPlayer compatibility.'
  s.license = { :type => 'Private' }
  s.author = 'Yinxinle'
  s.homepage = 'https://expo.dev'
  s.platforms = { :ios => '14.0' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Foundation', 'AVFoundation', 'MediaPlayer'
  s.swift_version = '5.0'
  s.source_files = '**/*.{h,m,mm,swift}'
end
