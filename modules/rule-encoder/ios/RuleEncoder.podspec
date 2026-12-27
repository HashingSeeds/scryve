Pod::Spec.new do |s|
  s.name           = 'RuleEncoder'
  s.version        = '0.1.0'
  s.summary        = 'Turns a rules search into numbers that sit near the rules it is about'
  s.description    = 'Turns a rules search into numbers that sit near the rules it is about'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'TensorFlowLiteC', '2.17.0'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.swift"
  # why: TensorFlowLiteC 2.17 gives wrong answers for 8-bit layers with a scale per row, and reads tables kept outside the flatbuffer as empty. A new model needs one scale per layer, stored inline.
  s.resource_bundles = { 'RuleEncoder' => ['model/*.tflite'] }
end
