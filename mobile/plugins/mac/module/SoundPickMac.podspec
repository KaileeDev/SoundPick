Pod::Spec.new do |s|
  s.name           = 'SoundPickMac'
  s.version        = '0.6.0'
  s.summary        = 'Native materials for the SoundPick Mac window'
  s.homepage       = 'https://expo.dev/modules/'
  s.license        = { :type => 'Proprietary' }
  s.author         = 'SoundPick'
  s.source         = { :path => '.' }
  s.platform       = :ios, '16.4'
  s.static_framework = true
  s.source_files   = '*.swift'
  s.dependency 'ExpoModulesCore'
end
