Pod::Spec.new do |s|
  s.name = 'SoundPickAirPlay'
  s.version = '0.7.4'
  s.summary = 'System audio route picker for SoundPick'
  s.homepage = 'https://github.com/KaileeDev/SoundPick'
  s.license = { :type => 'Proprietary' }
  s.author = 'SoundPick'
  s.source = { :path => '.' }
  s.platform = :ios, '16.4'
  s.static_framework = true
  s.swift_version = '5.9'
  s.source_files = '*.swift'
  s.frameworks = 'AVKit'
  s.dependency 'ExpoModulesCore'
end
