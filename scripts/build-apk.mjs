// 안드로이드 APK 를 만든다: npm run apk
// - 빌드 도구(JDK 21, Android SDK)는 프로젝트 폴더 옆 ../.toolchain 에 있다.
// - 서명 키는 ../.secrets 에 처음 한 번 만들고 계속 같은 키를 쓴다.
//   (키를 잃어버리면 같은 앱으로 업데이트할 수 없으니 .secrets 폴더를 꼭 백업할 것)
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const android = join(root, 'android');
const toolchain = process.env.DOCVIEWER_TOOLCHAIN || join(root, '..', '.toolchain');
const secrets = process.env.DOCVIEWER_SECRETS || join(root, '..', '.secrets');
const javaHome = join(toolchain, 'jdk-21');
const sdk = join(toolchain, 'android-sdk');

for (const p of [javaHome, sdk]) {
  if (!existsSync(p)) {
    console.error(`빌드 도구가 없어요: ${p}`);
    process.exit(1);
  }
}

// 버전이 서로 다르면 새 버전 알림이 끝없이 뜨거나 업데이트가 깔리지 않는다
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const named = /versionName\s+"([^"]+)"/.exec(readFileSync(join(android, 'app', 'build.gradle'), 'utf8'))?.[1];
if (named !== version) {
  console.error(`버전이 달라요: package.json ${version} / android/app/build.gradle ${named}. 둘 다 올리고 versionCode 도 1 올려 주세요.`);
  process.exit(1);
}

const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  GRADLE_USER_HOME: join(toolchain, 'gradle-home'),
  PATH: `${join(javaHome, 'bin')};${process.env.PATH}`,
};

// SDK 위치
writeFileSync(join(android, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);

// 서명 키 (없으면 생성)
const keystore = join(secrets, 'docviewer-release.jks');
const propsFile = join(android, 'keystore.properties');
const secretProps = join(secrets, 'keystore.properties');
if (!existsSync(keystore) && !process.argv.includes('--new-key')) {
  console.error(`서명 키가 없어요: ${keystore}\n백업해 둔 .secrets 폴더를 되돌려 주세요. 새 키로 만들면 이미 깔린 앱을 업데이트할 수 없어요.\n(정말 새로 만들려면: npm run apk -- --new-key)`);
  process.exit(1);
}
if (!existsSync(keystore)) {
  mkdirSync(secrets, { recursive: true });
  const password = randomBytes(18).toString('base64url');
  execFileSync(
    join(javaHome, 'bin', 'keytool.exe'),
    ['-genkeypair', '-keystore', keystore, '-alias', 'docviewer', '-keyalg', 'RSA', '-keysize', '2048',
      '-validity', '10000', '-storepass', password, '-keypass', password, '-dname', 'CN=DocViewer'],
    { env, stdio: 'ignore' },
  );
  const props = [
    `storeFile=${keystore.replace(/\\/g, '/')}`,
    `storePassword=${password}`,
    'keyAlias=docviewer',
    `keyPassword=${password}`,
  ].join('\n');
  writeFileSync(secretProps, props + '\n');
  console.log('새 서명 키를 만들었어요:', keystore);
}
copyFileSync(secretProps, propsFile);

// 빌드
// 현재 폴더 실행을 막아 둔 환경(NoDefaultCurrentDirectoryInExePath)도 있어 경로를 명시한다.
execFileSync('cmd.exe', ['/c', '.\\gradlew.bat', 'assembleRelease', '--no-daemon', '--console=plain'], {
  cwd: android,
  env,
  stdio: 'inherit',
});

const outDir = join(root, 'release');
mkdirSync(outDir, { recursive: true });
const apk = join(outDir, `DocViewer-${version}.apk`);
copyFileSync(join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk);
console.log('\nAPK 완성:', apk);
