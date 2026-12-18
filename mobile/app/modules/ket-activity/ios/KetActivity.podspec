Pod::Spec.new do |s|
  s.name           = 'KetActivity'
  s.version        = '0.1.0'
  s.summary        = 'Live Activities for the ket app.'
  s.description    = 'Starts, updates and ends the Live Activity that follows each paired Mac, and hands over its push tokens.'
  s.license        = 'MIT'
  s.author         = 'ket'
  s.homepage       = 'https://ketapp.dev'
  s.platforms      = { :ios => '17.0' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'ActivityKit'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
