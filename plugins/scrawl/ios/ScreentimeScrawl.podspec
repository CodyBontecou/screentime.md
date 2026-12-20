# ScrawlKit for development builds (docs/scrawl.md). Only linked when the app is prebuilt with
# SCREENTIME_SCRAWL=1; plugins/with-scrawl.cjs adds this pod and calls it from SceneDelegate.
Pod::Spec.new do |s|
  s.name = 'ScreentimeScrawl'
  s.version = '1.0.0'
  s.summary = 'Starts ScrawlKit in the app window of development builds'
  s.description = s.summary
  s.license = 'MIT'
  s.author = 'screentime.md'
  s.homepage = 'https://github.com/kitlangton/scrawl'
  s.platforms = { :ios => '18.0' }
  s.swift_version = '5.9'
  s.source = { :path => '.' }
  s.static_framework = true
  s.source_files = '*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  # Same pin as Health.md and Whereday.
  spm_dependency(s,
    url: 'https://github.com/kitlangton/scrawl',
    requirement: { kind: 'revision', revision: '6d4fa333475ef5170c4df683e306480f8618b95a' },
    products: ['ScrawlKit'])
end
