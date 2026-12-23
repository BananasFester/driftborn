import { controlsHtml, device, isIPhone, isStandalone } from '../../ui/controls';

/** Stands in for ui/screens.ts: the live game's panels, except the title, which leaves room for the scene behind it. */
export * from '../../ui/screens';

export function titleHtml(hasSave: boolean, confirmNew: boolean): string {
  return `
    <div class="screen title-screen">
      <div class="title-logo">DRIFTBORN</div>
      <div class="title-sub">salvage · build · survive</div>
      <div class="menu">
        ${hasSave ? '<button class="btn primary" data-action="continue">Continue</button>' : ''}
        <button class="btn ${hasSave ? '' : 'primary'}" data-action="new">${confirmNew ? 'Overwrite save and start over?' : 'New Game'}</button>
        <button class="btn" data-action="options">Options</button>
      </div>
      <div class="title-foot">
        ${device.touch ? '' : controlsHtml()}
        <div class="dim small">Progress saves when you dock and when you finish a quest.</div>
        ${isIPhone && !isStandalone() ? '<div class="tip small">For fullscreen, tap <b>Share</b> then <b>Add to Home Screen</b>, and launch Driftborn from there.</div>' : ''}
      </div>
    </div>`;
}
