import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

test('video unblur follows site mutations and restores filters when disabled', async () => {
  const result = await Bun.build({
    entrypoints: ['src/content/index.ts'],
    target: 'browser',
    format: 'iife',
  });
  expect(result.success).toBe(true);
  const window = new Window({ url: 'https://example.com/' });
  let listener: (
    message: unknown,
    sender: unknown,
    reply: (response: unknown) => void,
  ) => void;
  Object.assign(window, {
    chrome: {
      runtime: {
        id: 'rcr-test',
        onMessage: {
          addListener: (callback: typeof listener) => {
            listener = callback;
          },
        },
      },
      storage: {
        local: {
          get: (_keys: unknown, callback: (value: unknown) => void) =>
            callback({}),
        },
        onChanged: { addListener: () => {} },
      },
    },
  });
  window.document.body.innerHTML = `
    <style>.recording { filter: brightness(0.8) blur(12px) !important; }</style>
    <div class="recording"><video style="filter: contrast(1.2) blur(8px) !important"></video><button>Play</button></div>
    <aside style="filter: blur(6px)">Unrelated content</aside>`;
  const setupWindowGlobals = () => {
    Object.assign(globalThis, {
      window,
      document: window.document,
      Document: window.Document,
      Node: window.Node,
      Element: window.Element,
      HTMLElement: window.HTMLElement,
      MutationObserver: window.MutationObserver,
      CustomEvent: window.CustomEvent,
      MouseEvent: window.MouseEvent,
      Event: window.Event,
      location: window.location,
      chrome: (window as unknown as Record<string, unknown>).chrome,
      requestAnimationFrame: window.requestAnimationFrame.bind(window),
    });
  };
  setupWindowGlobals();
  // biome-ignore lint/security/noGlobalEval: test helper for executing bundled scripts
  const globalEval = globalThis.eval;
  (window as unknown as Record<string, unknown>).eval = (code: string) => {
    setupWindowGlobals();
    return globalEval(code);
  };
  try {
    const code = await result.outputs[0].text();
    const fn = new Function(
      'window',
      'document',
      'chrome',
      'location',
      'CustomEvent',
      'Event',
      'MouseEvent',
      'MutationObserver',
      'HTMLElement',
      'Element',
      'Node',
      'Document',
      'requestAnimationFrame',
      'setTimeout',
      'clearTimeout',
      code,
    );
    fn.call(
      window,
      window,
      window.document,
      (window as unknown as { chrome: unknown }).chrome,
      window.location,
      window.CustomEvent,
      window.Event,
      window.MouseEvent,
      window.MutationObserver,
      window.HTMLElement,
      window.Element,
      window.Node,
      window.Document,
      window.requestAnimationFrame.bind(window),
      window.setTimeout.bind(window),
      window.clearTimeout.bind(window),
    );
    const video = window.document.querySelector('video');
    const player = window.document.querySelector('div');
    const aside = window.document.querySelector('aside');
    const button = window.document.querySelector('button');
    if (!video || !player || !aside || !button)
      throw new Error('Missing video fixture');
    const configure = (config: Record<string, unknown>) => {
      listener?.(
        { type: 'RCR_CONFIG_CHANGED', config },
        { id: 'rcr-test' },
        () => {},
      );
    };
    expect(video.style.filter).toBe('contrast(1.2) blur(8px)');
    configure({ unblurVideos: true });
    await window.happyDOM.whenAsyncComplete();
    expect(video.style.filter).toBe('contrast(1.2) blur(0px)');
    expect(video.style.getPropertyPriority('filter')).toBe('important');
    expect(player.style.filter).toBe('brightness(0.8) blur(0px)');
    expect(aside.style.filter).toBe('blur(6px)');
    expect(button.hasAttribute('style')).toBe(false);

    video.style.setProperty('filter', 'contrast(1.5) blur(20px)', 'important');
    await window.happyDOM.whenAsyncComplete();
    expect(video.style.filter).toBe('contrast(1.5) blur(0px)');
    player.className = '';
    await window.happyDOM.whenAsyncComplete();
    expect(player.style.filter).toBe('');
    player.className = 'recording';
    await window.happyDOM.whenAsyncComplete();
    expect(player.style.filter).toBe('brightness(0.8) blur(0px)');

    const addedVideo = window.document.createElement('video');
    addedVideo.style.filter = 'blur(4px)';
    player.append(addedVideo);
    await window.happyDOM.whenAsyncComplete();
    expect(addedVideo.style.filter).toBe('blur(0px)');
    addedVideo.remove();
    await window.happyDOM.whenAsyncComplete();
    expect(addedVideo.style.filter).toBe('blur(4px)');

    configure({ unblurVideos: false });
    await window.happyDOM.whenAsyncComplete();
    expect(video.style.filter).toBe('contrast(1.5) blur(20px)');
    expect(video.style.getPropertyPriority('filter')).toBe('important');
    expect(player.style.filter).toBe('');
    expect(window.getComputedStyle(player).filter).toBe(
      'brightness(0.8) blur(12px)',
    );
    configure({ unblurVideos: true });
    configure({ unblurVideos: true, enabled: false });
    await window.happyDOM.whenAsyncComplete();
    expect(video.style.filter).toBe('contrast(1.5) blur(20px)');
    configure({ unblurVideos: true, disabledDomains: ['example.com'] });
    await window.happyDOM.whenAsyncComplete();
    expect(video.style.filter).toBe('contrast(1.5) blur(20px)');

    // Verify DOM clobbering resistance on video ownerDocument property
    const clobberedInput = window.document.createElement('input');
    clobberedInput.name = 'ownerDocument';
    video.appendChild(clobberedInput);
    expect(video.ownerDocument).toBeDefined();
  } finally {
    await window.happyDOM.close();
  }
});

test('bundled content script handles Force Unlock through its registered listener', async () => {
  const result = await Bun.build({
    entrypoints: ['src/content/index.ts', 'src/page-script/index.ts'],
    target: 'browser',
    format: 'iife',
  });
  expect(result.success).toBe(true);
  const window = new Window({ url: 'https://example.com/' });
  let listener: (
    message: unknown,
    sender: unknown,
    reply: (response: unknown) => void,
  ) => void;
  Object.assign(window, {
    chrome: {
      runtime: {
        id: 'rcr-test',
        onMessage: {
          addListener: (callback: typeof listener) => {
            listener = callback;
          },
        },
      },
      storage: {
        local: {
          get: (_keys: unknown, callback: (value: unknown) => void) =>
            callback({ rcr_settings: { enabled: false } }),
        },
        onChanged: { addListener: () => {} },
      },
    },
  });
  window.document.body.innerHTML =
    '<p oncontextmenu="return false">Blocked</p><div class="html5-video-player"><video oncontextmenu="return false"></video><div class="cover"></div><button>Play</button></div><input>';
  const pageScript = result.outputs.find((output) =>
    output.path.endsWith('page-script/index.js'),
  );
  const contentScript = result.outputs.find((output) =>
    output.path.endsWith('content/index.js'),
  );
  if (!pageScript || !contentScript)
    throw new Error('Missing bundled runtime scripts');
  const runCode = (code: string) => {
    const fn = new Function(
      'window',
      'document',
      'chrome',
      'location',
      'CustomEvent',
      'Event',
      'MouseEvent',
      'MutationObserver',
      'HTMLElement',
      'Element',
      'Node',
      'Document',
      'requestAnimationFrame',
      'setTimeout',
      'clearTimeout',
      code,
    );
    fn.call(
      window,
      window,
      window.document,
      (window as unknown as { chrome: unknown }).chrome,
      window.location,
      window.CustomEvent,
      window.Event,
      window.MouseEvent,
      window.MutationObserver,
      window.HTMLElement,
      window.Element,
      window.Node,
      window.Document,
      window.requestAnimationFrame.bind(window),
      window.setTimeout.bind(window),
      window.clearTimeout.bind(window),
    );
  };
  runCode(await pageScript.text());
  runCode(await contentScript.text());
  const setupWindowGlobals = () => {
    Object.assign(globalThis, {
      window,
      document: window.document,
      Document: window.Document,
      Node: window.Node,
      Element: window.Element,
      HTMLElement: window.HTMLElement,
      MutationObserver: window.MutationObserver,
      CustomEvent: window.CustomEvent,
      MouseEvent: window.MouseEvent,
      Event: window.Event,
      location: window.location,
      chrome: (window as unknown as Record<string, unknown>).chrome,
    });
  };
  setupWindowGlobals();
  // biome-ignore lint/security/noGlobalEval: test helper for executing bundled scripts
  const globalEval = globalThis.eval;
  (window as unknown as Record<string, unknown>).eval = (code: string) => {
    setupWindowGlobals();
    return globalEval(code);
  };
  window.eval(await pageScript.text());
  window.eval(await contentScript.text());
  const video = window.document.querySelector('video');
  const cover = window.document.querySelector('.cover');
  const button = window.document.querySelector('button');
  const input = window.document.querySelector('input');
  if (!video || !cover || !button || !input)
    throw new Error('Missing runtime elements');
  window.document.addEventListener(
    'contextmenu',
    (event) => event.preventDefault(),
    true,
  );
  const disabledEvent = new window.MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
  });
  video.dispatchEvent(disabledEvent);
  expect(disabledEvent.defaultPrevented).toBe(true);
  let response: unknown;
  listener?.({ type: 'RCR_FORCE_UNLOCK' }, { id: 'rcr-test' }, (value) => {
    response = value;
  });
  expect(response).toEqual({ status: 'unlocked' });
  const toastHost = window.document.getElementById('__rcr_toast_host__');
  expect(toastHost).not.toBeNull();
  expect(
    window.document.querySelector('p')?.hasAttribute('oncontextmenu'),
  ).toBe(false);
  expect(video.hasAttribute('oncontextmenu')).toBe(false);
  const mediaEvent = new window.MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
  });
  video.dispatchEvent(mediaEvent);
  expect(mediaEvent.defaultPrevented).toBe(false);
  const controlEvent = new window.MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
  });
  button.dispatchEvent(controlEvent);
  expect(controlEvent.defaultPrevented).toBe(true);
  const modifierEvent = new window.MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    shiftKey: true,
  });
  button.dispatchEvent(modifierEvent);
  expect(modifierEvent.defaultPrevented).toBe(false);
  input.addEventListener('copy', (event) => event.preventDefault());
  const copyEvent = new window.Event('copy', { cancelable: true });
  input.dispatchEvent(copyEvent);
  expect(copyEvent.defaultPrevented).toBe(true);
  cover.style.setProperty('pointer-events', 'auto', 'important');
  let hits = [cover, video];
  Object.defineProperty(
    Object.getPrototypeOf(window.document),
    'elementsFromPoint',
    {
      value: () => hits,
    },
  );
  cover.dispatchEvent(
    new window.MouseEvent('mousemove', {
      bubbles: true,
      clientX: 10,
      clientY: 10,
    }),
  );
  expect(cover.style.pointerEvents).toBe('none');
  cover.dispatchEvent(
    new window.MouseEvent('mousemove', {
      bubbles: true,
      clientX: 10,
      clientY: 10,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 1050));
  expect(cover.style.pointerEvents).toBe('auto');
  expect(cover.style.getPropertyPriority('pointer-events')).toBe('important');
  // A player inside a web component: the document only hit-tests the host.
  for (const mode of ['open', 'closed'] as const) {
    const host = window.document.createElement('media-mosaic');
    window.document.body.append(host);
    const root = host.attachShadow({ mode });
    root.innerHTML = '<div class="video-js"><video></video><div></div></div>';
    const inner = root.querySelector('video') as unknown as typeof video;
    const shield = root.querySelector('div div') as unknown as typeof cover;
    Object.defineProperty(root, 'elementsFromPoint', {
      value: () => [shield, inner, host],
    });
    hits = [host as unknown as typeof cover];
    shield.dispatchEvent(
      new window.MouseEvent('mousedown', {
        bubbles: true,
        composed: true,
        button: 2,
      }),
    );
    expect(shield.style.pointerEvents).toBe('none');
  }
  // A control in a closed root: the browser's path shows only the host.
  const sealed = window.document.createElement('media-mosaic');
  window.document.body.append(sealed);
  const vault = sealed.attachShadow({ mode: 'closed' });
  vault.innerHTML = '<video></video><button>Play</button>';
  const play = vault.querySelector('button') as unknown as typeof button;
  Object.defineProperty(vault, 'elementsFromPoint', {
    value: () => [play, vault.querySelector('video'), sealed],
  });
  hits = [sealed as unknown as typeof cover];
  sealed.dispatchEvent(
    new window.MouseEvent('mousedown', { bubbles: true, button: 2 }),
  );
  expect(play.style.pointerEvents).toBe('');
  // PhotoSwipe + video.js: the video is not hit-testable, the wrapper takes the click.
  const mosaic = window.document.createElement('media-mosaic');
  window.document.body.append(mosaic);
  const tree = mosaic.attachShadow({ mode: 'open' });
  tree.innerHTML =
    '<div class="pswp" role="dialog"><div class="pswp__item" role="group"><div class="video-js" role="region"><video style="pointer-events: none"></video></div></div></div>';
  const wrapper = tree.querySelector('.video-js') as unknown as typeof cover;
  const film = tree.querySelector('video') as unknown as typeof video;
  Object.defineProperty(Object.getPrototypeOf(film), 'getBoundingClientRect', {
    value: () => ({ left: 0, right: 100, top: 0, bottom: 100 }),
  });
  Object.defineProperty(tree, 'elementsFromPoint', {
    value: () => [wrapper, tree.querySelector('.pswp__item'), mosaic],
  });
  hits = [mosaic as unknown as typeof cover];
  wrapper.addEventListener('contextmenu', (event) => event.preventDefault());
  wrapper.dispatchEvent(
    new window.MouseEvent('pointerdown', {
      bubbles: true,
      composed: true,
      button: 2,
      clientX: 10,
      clientY: 10,
    }),
  );
  expect(film.style.pointerEvents).toBe('auto');
  // A modal above page media must stay clickable.
  const modal = window.document.createElement('div');
  modal.setAttribute('role', 'dialog');
  modal.innerHTML = '<p>Delete this file?</p>';
  window.document.body.append(modal);
  const question = modal.querySelector('p') as unknown as typeof cover;
  hits = [question, modal as unknown as typeof cover, video];
  question.dispatchEvent(
    new window.MouseEvent('mousedown', { bubbles: true, button: 2 }),
  );
  expect(modal.style.pointerEvents).toBe('');
  const filmEvent = new window.MouseEvent('contextmenu', {
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  film.dispatchEvent(filmEvent);
  expect(filmEvent.defaultPrevented).toBe(false);
  await window.happyDOM.close();
});

test('content script rereads stale settings and applies them to the existing page', async () => {
  const result = await Bun.build({
    entrypoints: ['src/content/index.ts'],
    target: 'browser',
    format: 'iife',
  });
  const window = new Window({ url: 'https://example.com/' });
  const reads: ((value: unknown) => void)[] = [];
  let changed: (changes: unknown, area: string) => void = () => {};
  let listener: (
    message: unknown,
    sender: unknown,
    reply: (response: unknown) => void,
  ) => void = () => {};
  const chrome = {
    runtime: {
      id: 'rcr-test',
      onMessage: {
        addListener: (callback: typeof listener) => {
          listener = callback;
        },
      },
    },
    storage: {
      local: {
        get: (_keys: unknown, callback: (value: unknown) => void) =>
          reads.push(callback),
      },
      onChanged: {
        addListener: (callback: typeof changed) => {
          changed = callback;
        },
      },
    },
  };
  const scope: Record<string, unknown> = {
    window,
    document: window.document,
    chrome,
  };
  for (const name of [
    'CustomEvent',
    'Event',
    'MutationObserver',
    'HTMLElement',
    'Element',
    'Node',
    'Document',
  ] as const) {
    scope[name] = window[name];
  }
  try {
    new Function(...Object.keys(scope), await result.outputs[0].text())(
      ...Object.values(scope),
    );
    const send = (message: unknown) =>
      listener(message, { id: 'rcr-test' }, () => {});
    const style = () =>
      window.document.getElementById('__rcr_selection_style__');

    changed({ shieldEnabled: {} }, 'local');
    reads[0]({ shieldEnabled: true });
    expect(reads.length).toBe(2);
    reads[1]({ shieldEnabled: false });
    expect(style()).toBeNull();

    window.document.body.innerHTML = '<p oncopy="return false">Text</p>';
    send({ type: 'RCR_CONFIG_CHANGED', config: { restoreSelection: false } });
    send({ type: 'RCR_FORCE_UNLOCK' });
    expect(style()).not.toBeNull();

    send({ type: 'RCR_CONFIG_CHANGED', config: { enabled: false } });
    window.document.body.innerHTML = '<p oncopy="return false">Text</p>';
    send({ type: 'RCR_CONFIG_CHANGED', config: { enabled: true } });
    expect(window.document.querySelector('p')?.hasAttribute('oncopy')).toBe(
      false,
    );
  } finally {
    await window.happyDOM.close();
  }
});
