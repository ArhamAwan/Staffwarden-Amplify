// staffwarden.com/download: picks the right installer for this computer, fills in sizes and checksums from
// the server, and on a phone offers to send the link to a computer instead.
(() => {
  const $ = (id) => document.getElementById(id);
  const OS = {
    'mac-arm': { q: 'platform=darwin&arch=arm64', title: 'Download for Mac', chip: 'Apple chip', alt: 'Mac with Apple chip', steps: 'mac' },
    'mac-intel': { q: 'platform=darwin&arch=x64', title: 'Download for Mac', chip: 'Intel chip', alt: 'Mac with Intel chip', steps: 'mac' },
    win: { q: 'platform=win32&arch=x64', title: 'Download for Windows', chip: 'Windows 10 and 11', alt: 'Windows', steps: 'win' },
  };
  const info = {};
  const mb = (n) => `${Math.round(n / 1048576)} MB`;
  const ua = navigator.userAgent || '';
  const phone = /iPhone|iPod|Android.*Mobile|Mobile.*Firefox/i.test(ua) || (/iPad|Android/i.test(ua) && 'ontouchend' in document);
  // Which computer this is. Browsers on a Mac say "Intel" even on an Apple chip, so a Mac starts as an
  // Apple chip (most Macs today) unless the graphics name gives an Intel Mac away.
  function guess() {
    if (/Windows/i.test(ua)) return 'win';
    if (/Macintosh|Mac OS X/i.test(ua)) {
      try {
        const gl = document.createElement('canvas').getContext('webgl');
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
        const r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
        if (/Intel|AMD|Radeon|NVIDIA/i.test(r) && !/Apple/i.test(r)) return 'mac-intel';
      } catch { /* guess Apple chip */ }
      return 'mac-arm';
    }
    return 'win';
  }
  let os = guess();

  function paint() {
    const o = OS[os], d = info[os];
    $('dl-big-t').textContent = o.title;
    $('dl-big-s').textContent = [o.chip, d ? mb(d.size) : null, d ? `version ${d.version}` : null].filter(Boolean).join(' · ');
    const big = $('dl-big');
    if (d) { big.href = `/downloads/${encodeURIComponent(d.file)}`; big.setAttribute('download', ''); } else { big.href = '#install'; big.removeAttribute('download'); }
    const alt = $('dl-alt'); alt.textContent = '';
    if (phone) {
      // on a phone: plain links to each installer, for someone who wants to send the file on themselves
      alt.append('Or download it here:');
      Object.keys(OS).forEach((k, i, all) => { const d = info[k]; const a = document.createElement('a'); a.textContent = OS[k].alt; a.href = d ? `/downloads/${encodeURIComponent(d.file)}` : '#install'; alt.append(' ', a); if (i < all.length - 1) alt.append(','); });
    } else {
      alt.append('Not this computer?');
      Object.keys(OS).filter((k) => k !== os).forEach((k, i, all) => {
        const a = document.createElement('a'); a.href = '#install'; a.textContent = OS[k].alt;
        a.addEventListener('click', (e) => { e.preventDefault(); os = k; paint(); });
        alt.append(' ', a); if (i < all.length - 1) alt.append(' or');
      });
    }
    $('dl-which').hidden = phone || o.steps !== 'mac';
    for (const b of document.querySelectorAll('.dl-tabs button')) b.setAttribute('aria-pressed', String(b.dataset.os === os));
    for (const el of document.querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== o.steps;
  }
  for (const b of document.querySelectorAll('.dl-tabs button')) b.addEventListener('click', () => { os = b.dataset.os; paint(); });

  if (phone) {
    $('dl-phone').hidden = false;
    $('dl-big').hidden = true;
    $('dl-alt').classList.add('phone');
    $('dl-copy').addEventListener('click', async () => {
      const link = `${location.origin}/download`;
      try { await navigator.clipboard.writeText(link); $('dl-copy').textContent = 'Link copied'; } catch { $('dl-copy').textContent = link; }
    });
    const share = $('dl-share');
    if (navigator.share) share.addEventListener('click', () => navigator.share({ title: 'Staffwarden for your computer', url: `${location.origin}/download` }).catch(() => {}));
    else share.hidden = true;
  }

  $('dl-sums-b').addEventListener('click', () => {
    const box = $('dl-sums'), open = box.hidden;
    box.hidden = !open;
    $('dl-sums-b').setAttribute('aria-expanded', String(open));
    $('dl-sums-b').textContent = open ? 'Hide checksums' : 'Show checksums (SHA-256)';
  });

  paint();
  Promise.all(Object.keys(OS).map((k) => fetch(`/api/app/latest?${OS[k].q}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d && d.version) info[k] = d; }).catch(() => {})))
    .then(() => {
      const any = Object.values(info);
      if (any.length) {
        const v = any[0].version;
        $('dl-ver').innerHTML = '';
        const b = document.createElement('b'); b.textContent = `Version ${v}`; $('dl-ver').append(b);
        $('dl-size').textContent = `About ${Math.round(Math.max(...any.map((d) => d.size)) / 1048576 / 10) * 10} MB`;
        const box = $('dl-sums'); box.textContent = '';
        for (const d of any) { const n = document.createElement('span'); n.textContent = d.file; const c = document.createElement('code'); c.textContent = d.sha256; box.append(n, c); }
      } else {
        $('dl-ver').textContent = 'The app is being updated. Try again in a few minutes.';
        $('dl-sums-b').hidden = true;
      }
      paint();
    });
})();
