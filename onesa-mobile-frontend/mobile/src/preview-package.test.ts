import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import previewSigning from '../plugins/withPreviewSigning.cjs';

async function regenerate(contents: string) {
  const config = previewSigning({ name: 'Onesa Mobile', slug: 'onesa-mobile', android: { package: 'onesa.mobile' } });
  const result = await config.mods.android.appBuildGradle({
    ...config,
    modResults: { language: 'groovy', contents },
    modRequest: { projectRoot: process.cwd(), platform: 'android', modName: 'appBuildGradle' },
  });
  return result.modResults.contents;
}

test('regenerating Android restores the lab-only package suffix exactly once', async () => {
  const committed = readFileSync(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
  const withoutPreview = committed.replace(/        if \(findProperty\('onesaLabPreview'\)[^}]+}\n/, '');
  assert.doesNotMatch(withoutPreview, /applicationIdSuffix/);
  const rebuilt = await regenerate(withoutPreview);
  assert.match(rebuilt, /if \(findProperty\('onesaLabPreview'\) == 'true'\) \{\s+applicationIdSuffix '\.preview'\s+}/);
  assert.equal(rebuilt.match(/applicationIdSuffix/g)?.length, 1);
  assert.equal(await regenerate(rebuilt), rebuilt);
  assert.equal(await regenerate(committed), committed);
  await assert.rejects(regenerate(withoutPreview.replaceAll("'onesa.mobile'", "'other.app'")), /package settings/);
});
