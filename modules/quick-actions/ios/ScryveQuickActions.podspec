Pod::Spec.new do |s|
  s.name           = 'ScryveQuickActions'
  s.version        = '0.1.0'
  s.summary        = 'Home screen quick actions for Scryve'
  s.description    = 'Registers and delivers home screen app-icon quick actions on iOS'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
