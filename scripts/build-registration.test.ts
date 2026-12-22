import { expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function runSigningArgs(env: Record<string, string>) {
  const script = await Bun.file('build.sh').text();
  const block = script.slice(
    script.indexOf('if [[ "${ALLOW_UNSIGNED:-0}" == "1" ]]; then'),
    script.indexOf('rm -rf "$BUILD_DIR"'),
  );
  const proc = Bun.spawn(
    ['bash', '-c', `set -eu\n${block}\necho "\${SIGNING_ARGS[@]}"`],
    {
      env: { ...process.env, ...env },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;
  return { code, stdout, stderr };
}

async function runVerifyBlock(env: Record<string, string>) {
  const script = await Bun.file('build.sh').text();
  const block = script.slice(
    script.indexOf(
      'if [[ "${ALLOW_UNSIGNED:-0}" == "1" ]]; then\n  echo "🔏 Applying ad-hoc',
    ),
    script.indexOf('# Xcode automatically registers macOS build products.'),
  );
  const proc = Bun.spawn(
    [
      'bash',
      '-c',
      `set -eu
ROOT_DIR=/tmp
APP_PATH=/build/app
APPEX_PATH=/build/extension
codesign() { echo "codesign $*"; }
spctl() { echo "spctl $*"; }
${block}`,
    ],
    {
      env: { ...process.env, ...env },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  const stdout = await new Response(proc.stdout).text();
  const code = await proc.exited;
  return { code, stdout };
}

async function runCleanup(
  scratch: string,
  env: Record<string, string>,
  mockCodesign = ':;',
) {
  const script = await Bun.file('build.sh').text();
  const block = script
    .slice(script.indexOf('INSTALLED_APP='), script.indexOf('\necho ""'))
    .replace(
      'INSTALLED_APP="/Applications/$APP_NAME.app"',
      'INSTALLED_APP="$SCRATCH/installed"',
    )
    .replace(
      '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
      'lsregister',
    );

  const proc = Bun.spawn(
    [
      'bash',
      '-c',
      `set -eu
APP_PATH=/build/app
APPEX_PATH=/build/extension
plutil() { if [[ "$*" == *installed* && "\${MATCHING:-1}" == 0 ]]; then echo other.id; else echo app.id; fi; }
codesign() { ${mockCodesign} }
pluginkit() { if [[ "$1" == -m ]]; then if [[ "\${PRESENT:-1}" == 1 ]]; then echo "$APPEX_PATH"; fi; else echo "plugin $*"; fi; }
lsregister() { echo "services $*"; }
${block}`,
    ],
    {
      env: { ...process.env, SCRATCH: scratch, ...env },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  const stdout = await new Response(proc.stdout).text();
  const code = await proc.exited;
  return { code, stdout };
}

test('ALLOW_UNSIGNED=1 disables signing requirements and clears identity', async () => {
  const { code, stdout } = await runSigningArgs({ ALLOW_UNSIGNED: '1' });
  expect(code).toBe(0);
  expect(stdout).toContain('CODE_SIGNING_REQUIRED=NO');
  expect(stdout).toContain('CODE_SIGNING_ALLOWED=NO');
  expect(stdout).toContain('CODE_SIGN_IDENTITY=');
});

test('signed build without DEVELOPMENT_TEAM exits with diagnostic error', async () => {
  const { code, stderr } = await runSigningArgs({
    ALLOW_UNSIGNED: '0',
    DEVELOPMENT_TEAM: '',
  });
  expect(code).not.toBe(0);
  expect(stderr).toContain('Set DEVELOPMENT_TEAM for a signed build');
});

test('signed build with DEVELOPMENT_TEAM configures manual signing', async () => {
  const { code, stdout } = await runSigningArgs({
    ALLOW_UNSIGNED: '0',
    DEVELOPMENT_TEAM: 'TEAM123456',
    CODE_SIGN_IDENTITY: 'Developer ID Application',
  });
  expect(code).toBe(0);
  expect(stdout).toContain('DEVELOPMENT_TEAM=TEAM123456');
  expect(stdout).toContain('CODE_SIGN_STYLE=Manual');
  expect(stdout).toContain('CODE_SIGN_IDENTITY=Developer ID Application');
  expect(stdout).toContain('CODE_SIGNING_REQUIRED=YES');
  expect(stdout).toContain('CODE_SIGNING_ALLOWED=YES');
});

test('ALLOW_UNSIGNED=1 applies ad-hoc signature and verifies', async () => {
  const { code, stdout } = await runVerifyBlock({ ALLOW_UNSIGNED: '1' });
  expect(code).toBe(0);
  expect(stdout).toContain('Applying ad-hoc signature');
  expect(stdout).toContain('codesign -s - --force');
  expect(stdout).toContain('codesign --verify --strict /build/extension');
  expect(stdout).toContain('codesign --verify --strict /build/app');
  expect(stdout).not.toContain('spctl');
});

test('signed build performs deep codesign verification and spctl assessment', async () => {
  const { code, stdout } = await runVerifyBlock({ ALLOW_UNSIGNED: '0' });
  expect(code).toBe(0);
  expect(stdout).toContain('Validating signed app bundle');
  expect(stdout).toContain(
    'codesign --verify --deep --strict --verbose=2 /build/app',
  );
  expect(stdout).toContain(
    'spctl --assess --type execute --verbose=2 /build/app',
  );
});

test('development identity uses automatic signing and skips Gatekeeper', async () => {
  const env = {
    ALLOW_UNSIGNED: '0',
    DEVELOPMENT_TEAM: 'TEAM123456',
    CODE_SIGN_IDENTITY: 'Apple Development',
  };
  const signing = await runSigningArgs(env);
  expect(signing.code).toBe(0);
  expect(signing.stdout).toContain('CODE_SIGN_STYLE=Automatic');
  expect(signing.stdout).not.toContain('CODE_SIGN_STYLE=Manual');
  const verify = await runVerifyBlock(env);
  expect(verify.code).toBe(0);
  expect(verify.stdout).toContain('codesign --verify --deep');
  expect(verify.stdout).not.toContain('spctl');
});

const EXECUTABLE_MODE = 0o755;
const SHA1_HEX_LENGTH = 40;
const FAKE_HASH = 'A'.repeat(SHA1_HEX_LENGTH);

// Runs the real install script in a scratch checkout with every system tool mocked.
async function runInstall(
  identities: string,
  env: Record<string, string> = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'rcr-install-'));
  const bin = join(root, 'bin');
  const dest = join(root, 'Applications');
  await mkdir(bin);
  await mkdir(dest);
  const tool = async (path: string, body: string) => {
    await Bun.write(path, `#!/bin/bash\n${body}\n`);
    await chmod(path, EXECUTABLE_MODE);
  };
  await tool(
    join(bin, 'security'),
    `if [[ "$1 $2" == "find-identity -v" ]]; then printf '%s\\n' "$IDENTITIES"; elif [[ "$1" == find-identity ]]; then printf '%s\\n' "\${ALL_IDENTITIES:-}"; else
printf 'SHA-1 hash: ${FAKE_HASH}\\n-----BEGIN CERTIFICATE-----\\nx\\n-----END CERTIFICATE-----\\n'; fi`,
  );
  await tool(
    join(bin, 'openssl'),
    'grep -q BEGIN && echo "    organizationalUnitName    = TEAM123456"',
  );
  await tool(join(bin, 'plutil'), 'echo app.id');
  await tool(join(bin, 'ditto'), 'cp -R "$1" "$2"');
  await Promise.all(
    ['codesign', 'pluginkit', 'open', 'lsregister'].map((name) =>
      tool(join(bin, name), `echo "${name} $*"`),
    ),
  );
  await tool(
    join(root, 'build.sh'),
    'echo "build $DEVELOPMENT_TEAM $CODE_SIGN_IDENTITY"; mkdir -p "$(dirname "$0")/build/RightClickRestore.app"',
  );
  const script = await Bun.file('scripts/install-macos.sh').text();
  await Bun.write(
    join(root, 'scripts/install-macos.sh'),
    script.replace(
      'LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
      'LSREGISTER=lsregister',
    ),
  );
  try {
    const proc = Bun.spawn(['bash', join(root, 'scripts/install-macos.sh')], {
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        INSTALL_DIR: dest,
        IDENTITIES: identities,
        ...env,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    const code = await proc.exited;
    const installed = await stat(join(dest, 'RightClickRestore.app')).then(
      () => true,
      () => false,
    );
    return { code, stdout, stderr, installed };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const devIdentity = `  1) ${FAKE_HASH} "Apple Development: a@example.com (PERSON1234)"\n     1 valid identities found`;

test('install derives the team from the certificate and installs', async () => {
  const { code, stdout, installed } = await runInstall(devIdentity);
  expect(code).toBe(0);
  expect(stdout).toContain('build TEAM123456 Apple Development');
  expect(stdout).toContain('lsregister -u');
  expect(installed).toBe(true);
});

test('install without a usable identity explains the setup and builds nothing', async () => {
  const runs = await Promise.all([
    runInstall('     0 valid identities found'),
    runInstall(devIdentity, { DEVELOPMENT_TEAM: 'OTHERTEAM1' }),
  ]);
  runs.map(({ code, stdout, stderr, installed }) => {
    expect(code).not.toBe(0);
    expect(stderr).toContain('Manage Certificates');
    expect(stdout).not.toContain('build ');
    return expect(installed).toBe(false);
  });
});

test('install with an untrusted certificate points at the WWDR intermediate', async () => {
  const { code, stdout, stderr, installed } = await runInstall(
    '     0 valid identities found',
    {
      ALL_IDENTITIES: `  1) ${FAKE_HASH} "Apple Development: a@example.com (PERSON1234)" (CSSMERR_TP_NOT_TRUSTED)`,
    },
  );
  expect(code).not.toBe(0);
  expect(stderr).toContain('AppleWWDRCAG3.cer');
  expect(stderr).toContain('security add-certificates');
  expect(stderr).not.toContain('Manage Certificates');
  expect(stdout).not.toContain('build ');
  expect(installed).toBe(false);
});

test('install with an expired certificate asks for a new one, not the intermediate', async () => {
  const { code, stderr } = await runInstall('     0 valid identities found', {
    ALL_IDENTITIES: `  1) ${FAKE_HASH} "Apple Development: a@example.com (PERSON1234)" (CSSMERR_TP_CERT_EXPIRED)`,
  });
  expect(code).not.toBe(0);
  expect(stderr).toContain('Manage Certificates');
  expect(stderr).not.toContain('AppleWWDRCAG3.cer');
});

// Xcode must embed the appex before it signs the app; copying it in afterwards
// breaks the seal on every signed build.
test('the project embeds the extension into PlugIns and build.sh never adds it', async () => {
  const project = await Bun.file(
    'SafariExtension/RightClickRestore/RightClickRestore.xcodeproj/project.pbxproj',
  ).text();
  const phases = project
    .split('isa = PBXCopyFilesBuildPhase;')
    .slice(1)
    .map((phase) => phase.slice(0, phase.indexOf('};')));
  expect(phases.length).toBeGreaterThan(0);
  phases.map((phase) => expect(phase).toContain('dstSubfolderSpec = 13;'));
  expect(await Bun.file('build.sh').text()).not.toContain('cp -R');
});

test('build cleanup targets only the build copy and honors development registration', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'rcr-reg-'));
  try {
    await mkdir(join(scratch, 'installed'));
    for (const [registered, matching, present, expected] of [
      ['0', '1', '1', 'plugin -r /build/extension\nservices -u /build/app\n'],
      ['1', '1', '1', ''],
      ['0', '0', '1', ''],
      ['0', '1', '0', 'services -u /build/app\n'],
    ]) {
      const { code, stdout } = await runCleanup(scratch, {
        REGISTER_BUILD_APP: registered,
        MATCHING: matching,
        PRESENT: present,
      });
      expect(code).toBe(0);
      expect(stdout).toBe(expected);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('installed-app cleanup proceeds non-blockingly even when installed app codesign check fails', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'rcr-verify-'));
  try {
    await mkdir(join(scratch, 'installed'));
    const failingCodesign =
      'if [[ "$*" == *installed* ]]; then echo "unsigned" >&2; return 1; fi;';
    const { code, stdout } = await runCleanup(
      scratch,
      { REGISTER_BUILD_APP: '0' },
      failingCodesign,
    );
    expect(code).toBe(0);
    expect(stdout).toBe('plugin -r /build/extension\nservices -u /build/app\n');
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
