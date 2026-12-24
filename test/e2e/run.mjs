// The page in a real browser, at desktop and phone widths.
//   npm run e2e            check
//   SHOTS=1 npm run e2e    check and refresh the pictures in docs/images
// CHROME=/path/to/chrome picks the browser; otherwise the installed Chrome.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serve } from '../../tools/serve.mjs';

const server = await serve(0);
const address = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  args: ['--disable-background-networking'],
});
let failed = 0;

async function check(name, size, body) {
  const context = await browser.newContext({ viewport: size, hasTouch: size.width < 500, isMobile: size.width < 500 });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  try {
    await page.goto(address);
    await page.locator('.gutter button').first().waitFor({ state: 'attached' });
    await page.locator('#size:not(:empty)').waitFor({ state: 'attached' });
    await body(page);
    assert.deepEqual(problems, [], 'console');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `the page scrolls sideways by ${wide}px`);
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message.split('\n').join('\n     ')}`);
  } finally {
    await context.close();
  }
}

const status = (page) => page.textContent('#status');
const until = (page, pattern) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#status').textContent), pattern.source);
const choose = async (page, id) => {
  await page.selectOption('#example', id);
  await page.waitForFunction((want) => document.querySelector('#example').value === want && document.querySelector('#size').textContent !== '', id);
  await page.waitForTimeout(150);
};
const stat = async (page, label) => Number((await page.textContent('#stats')).match(new RegExp(`${label}: (\\d+)`))?.[1]);
const lineOf = (page, start) => page.evaluate((s) => document.querySelector('textarea').value.split('\n').findIndex((l) => l.trim().startsWith(s)) + 1, start);
const row = (page, name) => page.locator('.row', { has: page.locator(`.name:text-is("${name}")`) }).first();
const terminal = (page, address) => page.locator('.terminal', { has: page.locator(`.address:text-is("${address}")`) });
const shoot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: `docs/images/${name}.png` }); };
const append = async (page, text) => {
  await page.locator('textarea').focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(text);
};

const desktop = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };
const small = { width: 320, height: 640 };

for (const size of [desktop, phone]) {
  const where = size === desktop ? 'desktop' : 'phone';
  const show = async (page, view) => { if (size !== desktop) await page.click(`.views [data-view="${view}"]`); };

  await check(`${where}: every machine runs its example without a violation`, size, async (page) => {
    await page.selectOption('#speed', '4');
    for (const [id, label, least, seconds] of [
      ['sorter', 'tall boxes in the side bin', 2, 8], ['traffic', 'people across', 1, 8], ['tank', 'level', 450, 6],
      ['lift', 'calls served', 2, 6], ['cylinders', 'parts stamped', 3, 3],
    ]) {
      await choose(page, id);
      await show(page, 'code');
      await page.click('#run');
      await show(page, 'machine');
      if (id === 'sorter') await page.click('[data-control="start"]');
      if (id === 'cylinders') await page.check('[data-control="auto"]');
      await page.waitForTimeout(seconds * 1000);
      assert.ok(await stat(page, label) >= least, `${id}: ${await page.textContent('#stats')}`);
      assert.equal(await page.textContent('#violations'), '', id);
      await shoot(page, `${where}-${id}`);
      await page.click('#run');
    }
  });

  await check(`${where}: breakpoint, stepping into a block, watch values`, size, async (page) => {
    await choose(page, 'tour');
    await show(page, 'code');
    const line = await lineOf(page, 'blink(period');
    await page.locator('.gutter button').nth(line - 1).click();
    await page.click('#run');
    await until(page, new RegExp(`Paused before line ${line}\\b`));
    assert.equal(await page.textContent('#run'), 'Continue');
    assert.equal(await page.locator('.gutter button.current').textContent(), String(line));
    await page.click('#into');
    await until(page, /in Blinker/);
    await shoot(page, `${where}-paused`);
    await show(page, 'data');
    assert.match(await page.textContent('#watch'), /Inside Blinker/);
    assert.equal((await row(page, 'period').locator('.value').textContent()).trim(), 'T#500ms');
    await shoot(page, `${where}-watch`);
    await page.click('#out');
    await show(page, 'data');
    await row(page, 'cycles').locator('.value').click();
    await page.locator('.value-input').fill('1000');
    await page.locator('.value-input').press('Enter');
    assert.equal(await row(page, 'cycles').locator('.value').textContent(), '1000');
    await page.click('#run');
    await until(page, new RegExp(`Paused before line ${line}\\b`));
    await show(page, 'data');
    assert.equal(await row(page, 'cycles').locator('.value').textContent(), '1001');
    // The rest of that scan takes the reading due at cycle 1001: 40 + 10 sin(1001 / 250) = 32.41.
    await page.click('#run');
    await until(page, new RegExp(`Paused before line ${line}\\b`));
    await show(page, 'data');
    await page.waitForFunction(() => /1002/.test(document.querySelector('#watch').textContent));
    await row(page, 'samples').locator('button.name').click();
    await row(page, '[1]').locator('button.name').click();
    assert.match(await row(page, 'value').locator('.value').textContent(), /^32\.4\d*$/);
  });

  await check(`${where}: a mistake is reported where it is, and fixing it runs`, size, async (page) => {
    await show(page, 'code');
    const lines = await page.evaluate(() => document.querySelector('textarea').value.split('\n').length);
    await append(page, 'PROGRAM Extra\nVAR n : INT; END_VAR\nn = 1;\nEND_PROGRAM');
    await page.locator('#problems button').waitFor();
    const message = await page.textContent('#problems');
    assert.match(message, new RegExp(`Line ${lines + 2}, column 3`));
    assert.match(message, /use ':=' to assign/);
    assert.equal(await page.locator('.gutter button.error').textContent(), String(lines + 2));
    await shoot(page, `${where}-error`);
    await page.click('#run');
    assert.doesNotMatch(await status(page), /Running/);
    page.once('dialog', (dialog) => dialog.accept());
    await page.click('#restore');
    await page.waitForFunction(() => !document.querySelector('#problems').children.length);
    await page.click('#run');
    await until(page, /Running/);
  });
}

await check('forcing an input from its terminal overrides the machine', desktop, async (page) => {
  await choose(page, 'sorter');
  await page.click('#run');
  await terminal(page, '%IX0.4').click();                 // force Start on
  await page.waitForTimeout(500);
  assert.equal(await terminal(page, '%QX0.0').getAttribute('data-on'), 'true');
  assert.equal(await terminal(page, '%IX0.4').getAttribute('data-forced'), 'true');
  await terminal(page, '%IX0.4').click();                 // force off
  await terminal(page, '%IX0.5').click();                 // force stop contact on
  await terminal(page, '%IX0.5').click();                 // force it open
  await page.waitForTimeout(300);
  assert.equal(await terminal(page, '%QX0.0').getAttribute('data-on'), 'false');
});

await check('a fault stops the run, names the line, and Reset recovers', desktop, async (page) => {
  await choose(page, 'tour');
  await append(page, 'PROGRAM Boom\nVAR a, b : INT; END_VAR\na := a / b;\nEND_PROGRAM');
  await page.click('#run');
  await until(page, /Stopped by a fault: division by zero/);
  assert.ok(await page.locator('#into').isDisabled());
  await page.click('#reset');
  await until(page, /Ready/);
});

await check('keyboard: F9 sets a breakpoint, F8 runs, F10 steps, Tab indents', desktop, async (page) => {
  await choose(page, 'cylinders');
  const line = await lineOf(page, 'aOut  :=');
  await page.evaluate((n) => {
    const area = document.querySelector('textarea');
    const at = area.value.split('\n').slice(0, n - 1).join('\n').length + 1;
    area.focus();
    area.setSelectionRange(at, at);
  }, line);
  await page.keyboard.press('F9');
  assert.equal(await page.locator('.gutter button.breakpoint').textContent(), String(line));
  await page.keyboard.press('F8');
  await until(page, new RegExp(`Paused before line ${line}\\b`));
  await page.keyboard.press('F10');
  await until(page, new RegExp(`Paused before line ${line + 1}\\b`));
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.querySelector('textarea').value.includes('    aOut  :=')));
  await page.keyboard.press('Control+z');
  assert.ok(await page.evaluate(() => !document.querySelector('textarea').value.includes('    aOut  :=')), 'undo');
});

await check('breakpoints move with their lines, and edits survive a reload', desktop, async (page) => {
  await choose(page, 'cylinders');
  const line = await lineOf(page, 'aOut  :=');
  await page.locator('.gutter button').nth(line - 1).click();
  await page.locator('textarea').focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.gutter button.breakpoint').textContent(), String(line + 1));
  await page.reload();
  await page.locator('#size:not(:empty)').waitFor();
  assert.equal(await page.inputValue('#example'), 'cylinders');
  assert.ok((await page.inputValue('textarea')).startsWith('\n'));
});

await check('the WebAssembly tab shows the module and offers it for download', desktop, async (page) => {
  await page.click('#tab-wat');
  assert.match(await page.textContent('#wat pre'), /^\(module/);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  assert.equal(download.suggestedFilename(), 'sorter.wasm');
});

await check('a program can be saved to a file and opened again', desktop, async (page) => {
  await choose(page, 'sorter');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  assert.equal(download.suggestedFilename(), 'sorter.st');
  const saved = readFileSync(await download.path(), 'utf8');
  assert.equal(saved, await page.inputValue('textarea'));
  await page.setInputFiles('#open-file', { name: 'mine.st', mimeType: 'text/plain', buffer: Buffer.from('PROGRAM Mine\r\nVAR n : INT; END_VAR\r\nn := n + 1;\r\nEND_PROGRAM\r\n') });
  await page.waitForFunction(() => document.querySelector('textarea').value.startsWith('PROGRAM Mine'));
  assert.ok(!(await page.inputValue('textarea')).includes('\r'));
  await page.click('#scan');
  assert.equal(await row(page, 'n').locator('.value').textContent(), '1');
});

await check('a paused status says which scan it is in', desktop, async (page) => {
  await choose(page, 'tour');
  await page.click('#into');
  await until(page, /Paused before line \d+\. Scan 1, 0\.01 s\./);
});

await check('breakpoints changed after an edit reach the program still running', desktop, async (page) => {
  await choose(page, 'tour');
  const line = await lineOf(page, 'cycles := cycles + 1');
  assert.ok(line > 0, 'the line to break on is in the tour');
  await page.click('#run');
  await until(page, /Running/);
  await append(page, '(* a note *)\n');
  await page.locator('.gutter button').nth(line - 1).click();
  await until(page, /Paused before line/);
  await page.locator('.gutter button').nth(line - 1).click();   // and off again
  await page.click('#scan');
  await until(page, /Stopped between scans/);
});

await check('a VAR_IN_OUT opened before the first run shows the variable it refers to', desktop, async (page) => {
  await choose(page, 'tour');
  await append(page, 'FUNCTION_BLOCK Bump VAR_IN_OUT target : INT; END_VAR target := target + 1; END_FUNCTION_BLOCK\nPROGRAM Z VAR total : INT := 41; bumper : Bump; END_VAR bumper(target := total); END_PROGRAM\n');
  await page.waitForTimeout(400);
  await page.click('#reset');
  await page.locator('.name:text-is("bumper")').click();
  await page.click('#scan');
  await page.click('#scan');
  assert.equal(await row(page, 'total').locator('.value').textContent(), '43');
  assert.equal(await row(page, 'target').locator('.value').textContent(), '43');
});

await check('pressing Enter on an unchanged REAL leaves its value alone', desktop, async (page) => {
  await choose(page, 'tour');
  await append(page, 'PROGRAM Z VAR ratio : REAL := 0.1234567891; same : BOOL; END_VAR same := ratio = 0.1234567891; END_PROGRAM\n');
  await page.waitForTimeout(400);
  await page.click('#reset');
  await row(page, 'ratio').locator('button.value').click();
  await page.locator('.value-input').press('Enter');
  await page.click('#scan');
  assert.equal(await row(page, 'same').locator('.value').textContent(), 'TRUE');
});

await check('the step buttons stay in reach while the watch table is on screen', desktop, async (page) => {
  await choose(page, 'sorter');
  await page.click('#scan');
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(200);
  for (const id of ['#run', '#scan', '#into']) {
    const box = await page.locator(id).boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= desktop.height, `${id} is at ${Math.round(box.y)}px`);
  }
  const code = await page.locator('.code-panel').boundingBox();
  const bar = await page.locator('.bar').boundingBox();
  assert.ok(code.y >= bar.y + bar.height - 1, 'the editor is hidden behind the toolbar');
});

await check('Restore example asks before it throws a program away', desktop, async (page) => {
  await choose(page, 'tour');
  const asked = [];
  let answer = 'dismiss';
  page.on('dialog', (dialog) => { asked.push(dialog.message()); dialog[answer](); });
  await page.click('#restore');                              // nothing to lose
  await page.waitForTimeout(200);
  assert.equal(asked.length, 0);
  await append(page, '(* mine *)\n');
  await page.click('#restore');
  assert.match(await page.inputValue('textarea'), /mine/);
  answer = 'accept';
  await page.click('#restore');
  await page.waitForFunction(() => !document.querySelector('textarea').value.includes('mine'));
  assert.equal(asked.length, 2);
});

await check('the status says so when the edited code has errors', desktop, async (page) => {
  await choose(page, 'tour');
  await append(page, 'oops');
  await page.locator('#problems button').waitFor();
  await until(page, /has errors/);
});

await check('no old module is offered when a program does not build', desktop, async (page) => {
  await choose(page, 'tank');
  await append(page, 'oops');
  await choose(page, 'tour');
  await page.selectOption('#example', 'tank');
  await page.locator('#problems button').waitFor();
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.evaluate(() => document.querySelector('#download').click());
  await page.waitForTimeout(400);
  assert.equal(downloads, 0);
});

await check('320px wide: all three panels fit', small, async (page) => {
  await page.click('#run');
  for (const view of ['code', 'machine', 'data']) {
    await page.click(`.views [data-view="${view}"]`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(wide <= 0, `${view} scrolls sideways by ${wide}px`);
    await shoot(page, `small-${view}`);
  }
});

// Labels in a machine drawing must stay inside it and clear of each other and of the people.
for (const size of [desktop, phone, small]) {
  await check(`${size.width}px: drawing labels do not collide or run off the edge`, size, async (page) => {
    for (const id of ['sorter', 'traffic', 'tank', 'lift', 'cylinders']) {
      await choose(page, id);
      if (size !== desktop) await page.click('.views [data-view="machine"]');
      const bad = await page.evaluate(() => {
        const svg = document.querySelector('#drawing');
        const edge = svg.getBoundingClientRect();
        const items = [...svg.querySelectorAll('text, .person')]
          .filter((n) => n.textContent || n.matches('.person'))
          .map((n) => ({ name: n.textContent || 'a waiting person', isText: n.tagName === 'text', box: n.getBoundingClientRect() }));
        const found = [];
        for (const a of items) {
          if (a.box.left < edge.left - 0.5 || a.box.right > edge.right + 0.5) found.push(`"${a.name}" runs off the drawing`);
          for (const b of items) {
            if (!a.isText || a === b) continue;
            const x = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
            const y = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
            if (x > -2 && y > 2) found.push(`"${a.name}" overlaps "${b.name}"`);
          }
        }
        return [...new Set(found)];
      });
      assert.deepEqual(bad, [], id);
    }
  });
}

await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'all browser checks passed');
process.exit(failed ? 1 : 0);
