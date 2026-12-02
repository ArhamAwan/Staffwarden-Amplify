'use strict';
// The break cover screen. It asks the main process what to show (company name, whether the person can end
// the break themselves, when it ends on its own) and refreshes when that changes.
const $ = (id) => document.getElementById(id);
function paint(info) {
  if (!info) return;
  const co = info.company || 'your company';
  $('cv-title').textContent = info.scheduled ? 'On a scheduled break' : 'On a break';
  $('cv-sub').textContent = `Your screen is hidden so your work for ${co} isn’t left on view while you’re away.`;
  const back = $('cv-back');
  back.hidden = false;
  if (info.endsItself) {
    back.hidden = true;
    $('cv-note').textContent = info.until
      ? `Your timer starts again on its own when you’re back${info.until ? `, by ${info.until} at the latest` : ''}.`
      : 'Your timer starts again on its own when you’re back.';
  } else {
    $('cv-note').textContent = 'Nothing is recorded while you’re on a break.';
  }
}
$('cv-back').addEventListener('click', async () => {
  $('cv-back').disabled = true;
  try { await window.tracker.coverResume(); } catch { $('cv-back').disabled = false; }
});
window.tracker.onCoverInfo((info) => paint(info));
window.tracker.coverInfo().then(paint).catch(() => {});
