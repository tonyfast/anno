import { exportControls, exportFallback } from "./export.js";
import { roleOptions } from "./roles.js";

export const focusCSS =
  "[data-anno-region]:focus{outline:none}" +
  "[data-anno-region]:focus-visible{outline:3px solid #fff;outline-offset:-3px;box-shadow:0 0 0 2px #000}" +
  // Reading mode: labels appear on hover, keyboard focus or tap (pin); shapes never tint what is underneath.
  "[data-anno-reading] [data-anno-region]:hover>[data-anno-label]:not([data-empty])," +
  "[data-anno-reading] [data-anno-region]:focus-within>[data-anno-label]:not([data-empty])," +
  "[data-anno-reading] [data-anno-pinned]>[data-anno-label]:not([data-empty]){display:block!important;opacity:1!important}" +
  "[data-anno-reading] [data-anno-shape]{background:transparent!important}" +
  // Label overlay on: every block's label stays visible over its shape, as text without a chip.
  "[data-anno-reading]:not([data-anno-plain]) [data-anno-fit]:not([data-empty]){display:block!important;opacity:1!important;background:transparent!important;color:#fff!important;text-shadow:0 1px 2px #000,0 0 3px #000}" +
  // Label overlay off: the layer becomes a plain page of text, with nothing absolutely positioned inside it.
  "[data-anno-plain]{background:#fff!important;color:#111!important;overflow:auto!important;pointer-events:auto!important;font:16px/1.5 system-ui,sans-serif!important}" +
  "[data-anno-plain] [data-anno-region]{position:relative!important;inset:auto!important;width:auto!important;height:auto!important;min-height:0!important;max-width:none!important;max-height:none!important;transform:none!important;clip-path:none!important;margin:.25em 0 0 1.25em!important;padding:0!important;pointer-events:auto!important}" +
  "[data-anno-plain] [data-anno-children]{position:relative!important;inset:auto!important;clip-path:none!important}" +
  "[data-anno-plain]>[data-anno-region]{margin-left:.5em!important}" +
  "[data-anno-plain] [data-anno-shape],[data-anno-plain] [data-anno-handle],[data-anno-plain] [data-anno-rotate]{display:none!important}" +
  "[data-anno-plain] [data-anno-label]:not([data-empty]){position:relative!important;inset:auto!important;transform:none!important;display:block!important;opacity:1!important;width:auto!important;height:auto!important;max-width:none!important;max-height:none!important;overflow:visible!important;padding:0!important;border-radius:0!important;background:none!important;color:inherit!important;text-shadow:none!important;font:inherit!important}" +
  // Forced-colors / high-contrast modes drop box-shadows, so draw outlines instead.
  "@media (forced-colors:active){[data-anno-shape]{box-shadow:none!important;outline:2px solid CanvasText;outline-offset:-2px}}";

export const importControls = `<details data-import>
  <summary>Load annotations</summary>
  <label>Annotation JSON URL <input data-import-url type="url" placeholder="https://example.com/annotations.json"></label>
  <button type="button" data-import-load>Load URL</button>
  <label>Or paste anno JSON <textarea data-import-text rows="4" placeholder="Paste anno JSON here"></textarea></label>
  <button type="button" data-import-paste>Load pasted JSON</button>
  <div data-import-status role="status" aria-live="polite"></div>
  <div data-import-reassign hidden>
    <span data-import-pending></span>
    <button type="button" data-import-pick>Reassign to element…</button>
    <button type="button" data-import-skip>Skip</button>
  </div>
  <div data-import-sources></div>
</details>`;

export const toolbarHTML = () => `
    <style>
      .wrap { position:relative; display:flex; flex-direction:column; box-sizing:border-box }
      .wrap.sized .panel { max-height:none }
      .bar { flex:none; flex-wrap:wrap }
      .bar button, .bar .grip { white-space:nowrap }
      .resize { position:absolute; right:3px; bottom:3px; width:16px; height:16px; cursor:nwse-resize;
                color:#aaa; font:12px/16px system-ui, sans-serif; text-align:center; user-select:none;
                touch-action:none; background:#222d; border-radius:3px }
      .resize:hover { color:#fff }
      .resize:focus-visible { outline:2px solid #2a9d8f }
      .bar { display:flex; gap:4px; padding:6px; background:#222; border-radius:8px;
             font:12px system-ui, sans-serif; box-shadow:0 2px 10px #0006; align-items:center }
      button { all:unset; cursor:pointer; padding:4px 8px; border-radius:5px; color:#eee; background:#444 }
      button:hover { background:#555 }
      button[aria-pressed="true"] { background:#2a9d8f; color:#fff }
      .bar > span { color:#aaa; padding:0 4px }
      .grip { cursor:grab; user-select:none; touch-action:none; border-radius:3px }
      .grip:hover { color:#fff }
      .grip:focus-visible { outline:2px solid #2a9d8f }
      .grip:active { cursor:grabbing }
      .panel { margin-top:6px; max-height:40vh; overflow:auto; flex:1 1 auto; min-height:0; background:#222; color:#ddd;
               border-radius:8px; font:12px system-ui, sans-serif; box-shadow:0 2px 10px #0006 }
      table { border-collapse:collapse; width:100% }
      th, td { text-align:left; padding:3px 5px; white-space:nowrap }
      th { position:sticky; top:0; background:#333; color:#aaa; font-weight:600 }
      input, select, textarea { font:inherit; color:#eee; background:#111; border:1px solid #555;
                      border-radius:4px; padding:2px 4px; box-sizing:border-box }
      [data-export-fallback] { padding:6px; color:#eee }
      [data-export-fallback] textarea { display:block; width:100%; min-height:5em }
      [data-export-fallback][hidden] { display:none }
      [data-import] { padding:6px 8px; overflow-wrap:anywhere }
      [data-import-url] { max-width:100%; box-sizing:border-box }
      [data-import-text] { display:block; width:100%; min-height:5em }
      input:focus, select:focus, textarea:focus { outline:2px solid #2a9d8f; border-color:transparent }
      textarea[name="label"] { width:110px; min-height:24px; resize:vertical; display:block }
      input[name="tags"] { width:110px; box-sizing:border-box; display:block; margin-top:2px }
      input[name="o-tags"] { flex:1 1 100px; min-width:80px }
      input[type="number"] { width:54px }
      input[name="level"] { width:44px }
      .outline-wrap { padding:6px 8px 10px; border-top:1px solid #333 }
      .outline-wrap summary { cursor:pointer; color:#fff; font-weight:600 }
      .history-wrap { padding:6px 8px 10px; border-top:1px solid #333 }
      .history-wrap summary { cursor:pointer; color:#fff; font-weight:600 }
      .history-wrap summary small { color:#999; font-weight:400; margin-left:6px }
      .history { list-style:none; margin:4px 0 0; padding:0; max-height:160px; overflow:auto }
      .history li { margin:0 }
      .history button { all:unset; box-sizing:border-box; width:100%; cursor:pointer; padding:3px 6px; border-radius:4px;
                        display:flex; gap:8px; color:#ddd }
      .history button:hover { background:#333 }
      .history button:focus-visible { outline:2px solid #2a9d8f }
      .history button[aria-current="step"] { background:#2a9d8f55; color:#fff }
      .history .undone { opacity:.5 }
      .history time { color:#999; flex:none; font-variant-numeric:tabular-nums }
      .bar button[disabled] { opacity:.35; cursor:default }
      .outline-wrap summary small { color:#999; font-weight:400; margin-left:6px }
      .outline ul { list-style:none; margin:2px 0 0 6px; padding:0 0 0 10px; border-left:2px solid #555 }
      .outline > ul, .outline > div > ul { margin-left:0; padding-left:0; border-left:none }
      .outline .item { display:flex; flex-wrap:wrap; gap:4px; align-items:center; padding:2px 3px; border-radius:5px }
      .outline .item[aria-current="true"] { background:#2a9d8f66; outline:2px solid #2a9d8f; outline-offset:-2px }
      @media (forced-colors:active) { .outline .item[aria-current="true"] { outline:3px solid Highlight } }
      .outline textarea { flex:1 1 130px; min-width:90px; field-sizing:content; resize:none; min-height:24px }
      .outline select { max-width:104px }
      .outline input[type="number"] { width:44px }
      .outline .item button { padding:1px 6px }
      .outline button[disabled] { opacity:.3; cursor:default }
      .outline .img-title { color:#aaa; margin:6px 0 2px; font-weight:600; display:flex; gap:8px; align-items:center }
      .outline .img-title select { max-width:11em }
      .outline .img-title button { margin-left:auto; padding:1px 6px; font-weight:400 }
      .outline .none { color:#999; margin:4px 0 }
      .bulk { display:flex; flex-wrap:wrap; gap:6px 8px; align-items:flex-end; padding-bottom:6px; margin-bottom:6px;
              border-bottom:1px solid #333 }
      .bulk[hidden] { display:none }
      .bulk label { display:flex; flex-direction:column; gap:2px; font-size:10px; color:#999 }
      .bulk input[type="number"] { width:54px }
      .bulk input[type="text"] { width:90px }
      .bulk .count { color:#fff; align-self:center }
      .bulk-actions { display:flex; flex-wrap:wrap; gap:4px; margin-left:auto }
      .foot-row { display:flex; flex-wrap:wrap; gap:6px 12px; align-items:center }
      .all { color:#aaa; display:flex; gap:4px; align-items:center; cursor:pointer }
      input[type="checkbox"] { width:14px; height:14px; padding:0; margin:0; accent-color:#2a9d8f }
      tbody tr[data-picked="true"] { background:#457b9d44 }
      td.pick { width:1px }
      [data-view="narrow"] td.pick, [data-view="compact"] td.pick { order:0 }
      .foot { padding:6px 8px;
              position:sticky; bottom:0; left:0; background:#222; border-top:1px solid #333 }
      .views { display:flex; flex-wrap:wrap; gap:4px; align-items:center }
      .views > span { color:#aaa; padding:0 2px }
      .foot button { white-space:nowrap }

      /* Narrow and compact views reflow each table row into a small card. */
      [data-view="narrow"] thead, [data-view="compact"] thead { display:none }
      [data-view="narrow"] table, [data-view="narrow"] tbody,
      [data-view="compact"] table, [data-view="compact"] tbody { display:block }
      [data-view="narrow"] tr, [data-view="compact"] tr {
        display:flex; flex-wrap:wrap; align-items:center; gap:4px 6px; padding:6px 8px; border-bottom:1px solid #333 }
      [data-view="narrow"] td, [data-view="compact"] td { padding:0 }
      [data-view="narrow"] td.img, [data-view="compact"] td.img { order:0; color:#aaa }
      [data-view="narrow"] td.level, [data-view="compact"] td.level { order:1; text-align:left }
      td.level::before { content:"L"; margin-right:3px }
      [data-view="wide"] td.level::before { content:none }
      [data-view="narrow"] td.shp, [data-view="compact"] td.shp { order:2; display:flex; align-items:center; flex:1 1 auto; padding-left:0 !important }
      [data-view="narrow"] td.act, [data-view="compact"] td.act { order:3; margin-left:auto }
      [data-view="narrow"] td.lab, [data-view="compact"] td.lab { order:4; flex:1 0 100% }
      [data-view="narrow"] textarea[name="label"], [data-view="compact"] textarea[name="label"], [data-view="narrow"] input[name="tags"], [data-view="compact"] input[name="tags"] { width:100%; box-sizing:border-box }
      [data-view="narrow"] td.box { order:5; flex:1 1 20%; min-width:0 }
      [data-view="narrow"] td.box::before { content:attr(data-label); display:block; font-size:10px; color:#999 }
      [data-view="narrow"] td.box input { width:100% }
      [data-view="narrow"] td.rol { order:2; flex:0 1 auto }
      [data-view="compact"] td.rol, [data-view="compact"] td.box { display:none }
      [data-view="narrow"] td.empty, [data-view="compact"] td.empty { flex:1 0 100% }
      .wrap[data-view="narrow"]:not(.sized), .wrap[data-view="compact"]:not(.sized) { width:min(360px, calc(100vw - 24px)) }
      tbody tr { cursor:pointer }
      tbody tr:hover { background:#333 }
      tbody tr[aria-current="true"] { background:#2a9d8f66; outline:2px solid #2a9d8f; outline-offset:-2px }
      tbody tr[aria-current="true"] input:not([type="checkbox"]), tbody tr[aria-current="true"] select, tbody tr[aria-current="true"] textarea { border-color:#2a9d8f; background:#0b1d1b }
      tbody tr[aria-current="true"] td.shp::before, tbody tr[aria-current="true"] td.pick::before { content:"▶"; color:#2a9d8f; margin-right:4px }
      @media (forced-colors:active) { tbody tr[aria-current="true"] { outline:3px solid Highlight } }
      .dot { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:6px }
      .single .img { display:none }
      td.level { text-align:center; color:#aaa }
      .empty { color:#999; cursor:default }
      .handle { cursor:grab; color:#999; padding:0 6px 0 0; user-select:none; border-radius:3px }
      .handle:hover { color:#fff }
      .handle:focus-visible { outline:2px solid #2a9d8f }
      button.mv { padding:1px 4px; margin-right:2px; font-size:10px; line-height:1.4 }
      button.mv[disabled] { opacity:.3; cursor:default }
      tbody tr.drop td { box-shadow:inset 0 2px #2a9d8f }
      tbody tr.dragging { opacity:.4 }
    </style>
    <div class="wrap">
    <div class="bar" role="toolbar" aria-label="anno">
      <span class="grip" role="button" tabindex="0" aria-label="Move anno toolbar. Drag, or use arrow keys (Shift for larger steps)." title="Drag to move (or arrow keys)">⠿ anno</span>
      <button data-tool="rect" aria-pressed="true" title="Draw rectangles">▭ Rect</button>
      <button data-tool="circle" aria-pressed="false" title="Draw circles / ellipses">◯ Circle</button>
      <button data-tool="wedge" aria-pressed="false" title="Draw a pie wedge">◔ Wedge</button>
      <label data-wedge-parent-control hidden>Wedge parent
        <select data-wedge-parent aria-label="Wedge drawing parent">
          <option value="root">Target root</option>
          <option value="selected">Selected region</option>
        </select>
      </label>
      <span data-wedge-status role="status" aria-live="polite"></span>
      <button data-act="container" title="Add a container: a box-less region that groups others, such as a main, a feed or a list (top level; use ▣ on an outline item to nest one)">▣ Container</button>
      <button data-act="pick" aria-pressed="false" title="Attach the overlay to any element: hover and click (Up/Down = parent/child, Esc cancels)">⌖ Pick</button>
      <button data-act="undo" title="Undo (Ctrl/Cmd+Z)" aria-label="Undo" disabled>↶</button>
      <button data-act="redo" title="Redo (Ctrl/Cmd+Shift+Z)" aria-label="Redo" disabled>↷</button>
      <button data-act="delete" title="Delete selected region (Del)">🗑</button>
      ${exportControls}
      <button data-act="read" title="Reading mode: hide the editing tools and just read the annotations">👓 Read</button>
      <button data-act="hide" title="Show/hide layers">👁</button>
      <button data-act="close" title="Remove anno">✕</button>
    </div>
    <div class="panel">
      ${exportFallback}
      ${importControls}
      <details class="table-wrap outline-wrap">
        <summary>Table <small>Shape, tags, box, rotation and bulk edit</small></summary>
      <form aria-label="Annotated regions" autocomplete="off">
        <table>
          <thead><tr><th class="pick"></th><th class="img">Layer</th><th title="Nesting depth: 1 = top level">Level</th><th>Shape</th><th title="ARIA role of the region">Role</th><th>Label</th>
            <th title="% of parent">X</th><th title="% of parent">Y</th><th title="% of parent">W</th><th title="% of parent">H</th><th title="Degrees clockwise (rectangles only)">Rot°</th><th></th></tr></thead>
          <tbody></tbody>
        </table>
        <div class="foot">
          <div class="bulk" hidden role="group" aria-label="Edit selected regions">
            <strong class="count" aria-live="polite">0 selected</strong>
            <label>Shape
              <select name="bulk-shape"><option value="">keep</option><option value="rect">rect</option><option value="circle">circle</option><option value="wedge">wedge</option><option value="container">container</option></select>
            </label>
            <label>Role <select name="bulk-role"><option value="">keep</option>${roleOptions()}</select></label>
            <label>Level <input type="number" name="bulk-level" min="1" step="1" placeholder="keep"></label>
            <label>Label <input type="text" name="bulk-label" placeholder="keep"></label>
            <label>X <input type="number" name="bulk-x" min="0" max="100" step="0.1" placeholder="keep"></label>
            <label>Y <input type="number" name="bulk-y" min="0" max="100" step="0.1" placeholder="keep"></label>
            <label>W <input type="number" name="bulk-w" min="0.1" max="100" step="0.1" placeholder="keep"></label>
            <label>H <input type="number" name="bulk-h" min="0.1" max="100" step="0.1" placeholder="keep"></label>
            <span class="bulk-actions">
              <button type="button" data-bulk="apply" title="Apply the filled-in fields to every selected region">Apply</button>
              <button type="button" data-bulk="duplicate" title="Duplicate the selected regions">⧉ Duplicate</button>
              <button type="button" data-bulk="remove" title="Delete the selected regions">✕ Delete</button>
              <button type="button" data-bulk="clear" title="Clear the selection">Clear</button>
            </span>
          </div>
          <div class="foot-row">
          <button type="button" data-row-act="add-root" title="Add a region">+ Add region</button>
          <label class="all"><input type="checkbox" name="pick-all"> Select all</label>
          <div class="views" role="group" aria-label="Table view">
            <span>View</span>
            <button type="button" data-view="auto" aria-pressed="true" title="Switch between wide and narrow by toolbar width">Auto</button>
            <button type="button" data-view="wide" aria-pressed="false" title="Wide: full table">▤ Wide</button>
            <button type="button" data-view="narrow" aria-pressed="false" title="Narrow: a card per region">▥ Narrow</button>
            <button type="button" data-view="compact" aria-pressed="false" title="Compact: shape and label only">▦ Compact</button>
          </div>
          </div>
        </div>
      </form>
      </details>
      <details class="outline-wrap" open>
        <summary>Outline <small>Enter adds a sibling; Alt+Up/Down changes row</small></summary>
        <div class="outline"></div>
      </details>
      <details class="history-wrap">
        <summary>History <small class="hcount"></small></summary>
        <ol class="history" reversed aria-label="Saved states, newest first"></ol>
      </details>
    </div>
    <span class="resize" role="button" tabindex="0" aria-label="Resize anno toolbar. Drag, or use arrow keys (Shift for larger steps). Double-click or press Enter to reset." title="Drag to resize (double-click to reset)">◢</span>
    </div>`;

export const readerHTML = () => `
    <style>
      .reader { background:#222; color:#eee; border-radius:8px; font:13px/1.4 system-ui, sans-serif; box-shadow:0 2px 10px #0006; max-width:100% }
      .rbar { display:flex; flex-wrap:wrap; gap:6px 8px; align-items:center; padding:6px 8px }
      .rtitle { color:#aaa; font-weight:600 }
      .rover { display:inline-flex; align-items:center; gap:4px; cursor:pointer; white-space:nowrap }
      .rstatus { flex:1 1 220px; min-width:0 }
      .reader[data-collapsed] .rbar { padding:3px; gap:0 }
      .reader[data-collapsed] .rbar > :not([data-r="collapse"]), .reader[data-collapsed] [data-import], .reader[data-collapsed] [data-export-fallback], .reader[data-collapsed] .rlist { display:none !important }
      button { all:unset; cursor:pointer; padding:4px 9px; border-radius:5px; color:#eee; background:#444; white-space:nowrap }
      button:hover { background:#555 }
      button:focus-visible { outline:2px solid #2a9d8f }
      button[aria-pressed="true"], button[aria-expanded="true"] { background:#2a9d8f; color:#fff }
      select, textarea { font:inherit; color:#eee; background:#111; border:1px solid #555; border-radius:4px; padding:2px 4px; box-sizing:border-box }
      [data-import] { padding:6px 8px; overflow-wrap:anywhere }
      [data-import-url] { max-width:100%; box-sizing:border-box }
      [data-import-text] { display:block; width:100%; min-height:5em }
      [data-export-fallback] { padding:6px 8px }
      [data-export-fallback] textarea { display:block; width:100%; min-height:5em }
      [data-export-fallback][hidden] { display:none }
      .rlist { max-height:40vh; overflow:auto; padding:2px 8px 8px; border-top:1px solid #333 }
      .rlist[hidden] { display:none }
      .rlist ul { list-style:none; margin:0; padding:0 0 0 14px; border-left:2px solid #555 }
      .rlist > ul, .rlist > .rt + ul { padding-left:0; border-left:none }
      .rlist li button { background:none; padding:3px 6px; text-align:left; white-space:normal }
      .rlist li button:hover { background:#333 }
      .rlist small { color:#9ab; margin-left:6px }
      .rt { color:#aaa; font-weight:600; margin:6px 0 2px }
      .sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap }
    </style>
    <div class="reader" role="region" aria-label="anno reading mode">
      <div class="rbar">
        <button type="button" data-r="collapse" aria-expanded="true" title="Collapse or expand the reading bar">▾ anno</button>
        <span class="rstatus">Hover, tap or Tab to a shape to read its annotation.</span>
        <button type="button" data-r="contents" aria-expanded="false" aria-controls="rlist">☰ Contents</button>
        <label class="rover" title="Show the labels over the shapes, or clear to read them as plain text"><input type="checkbox" data-r="overlay" checked> Label overlay</label>
        ${exportControls}
        <button type="button" data-r="hide" aria-pressed="false" title="Hide the annotations to use the page underneath">Hide</button>
        <button type="button" data-r="edit" title="Back to the editing tools">✎ Edit</button>
        <button type="button" data-r="close" aria-label="Close anno" title="Close anno">✕</button>
      </div>
      ${exportFallback}
      ${importControls}
      <div class="rlist" id="rlist" hidden></div>
      <div class="sr" role="status" aria-live="polite"></div>
    </div>`;
