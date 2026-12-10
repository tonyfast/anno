# anno

Live install page and demo: https://tonyfast.github.io/anno/

A bookmarklet that adds a semantic layer over selected images, comics, and visualizations. You choose a target and draw nested rectangular, circular, elliptical, or pie-wedge regions on it, then label each one.

## Build

```sh
pixi run build      # writes dist/index.html (install page), dist/bookmarklet.js (the script), dist/loader.txt and loader-read.txt (the bookmarks)
pixi run npm test   # export regression tests
```

The script is far too long to be a `javascript:` bookmark, so the bookmark is a ~400-character **loader** that adds `<script src="https://tonyfast.github.io/anno/bookmarklet.js">` to the page (and just toggles the overlay if it is already running). To host it somewhere else, set `ANNO_BASE`, e.g. `ANNO_BASE=http://localhost:8000/ pixi run build`. Open `dist/index.html` (or the live site) and drag the **anno** link to your bookmarks bar; "Can't drag it?" has the URL to paste into a hand-made bookmark.

A page whose Content Security Policy blocks external scripts or `javascript:` URLs won't run it. For those, a browser extension or userscript would be the way to go.

### Load annotations with the bookmarklet

Start anno on the page and open **Load annotations** in the editing panel or reading bar. Enter the URL of an anno JSON export and choose **Load URL**, or paste raw anno JSON and choose **Load pasted JSON**. Repeat with other sources; regions for the same target are appended rather than replacing existing annotations. Source URLs and numbered pasted imports are listed in the panel and identified in the outline and reader contents. The same URL can be loaded once per session; pasted data can be loaded more than once. If some targets don't match the page (for example a desktop-only container on a mobile layout), choose **Reassign to element…**, pick the element they belong on, or **Skip** them before loading another source. Exported container targets also carry a `selectors` array (an id, attributes, classes and an ancestor-anchored path, most specific first, each unique on the page it was made on). On import, `src` is tried first, then each selector in order, so one file can match different layouts; you can add or edit alternates by hand (e.g. `"selectors": ["#_imageList", "#_viewer"]`).

The overlay container has its own ARIA role. Pick it with **container role** in the outline (saved with the page), set `data-anno-role` on the target element, or give an image entry in anno JSON a `role`. Reading mode leaves it unset unless one is given; editing uses `group`.

The reading bar starts collapsed to a small **anno** pill (the status is still announced to screen readers); use it to expand the status and buttons. The choice is remembered in this browser.

Rectangles can be rotated (circles cannot). Drag the ↻ handle on the current region (Shift snaps to 15°, double-click resets), press `[` `]` (1°) or `{` `}` (15°), or edit the **Rot°** column. A region turns about the centre of its box and its children turn with it. In anno JSON it is `rotation` in degrees clockwise (omitted when 0); HTML and SVG exports apply it as a transform, COCO gets the rotated corners as the segmentation polygon (`bbox` is the enclosing axis-aligned box), and CVAT gets `rotation` on a `<box>`, or a polygon when a parent is also rotated. Re-levelling a region under or out of a rotated parent resets its rotation.

Each table row and outline item has a **⌖** button that moves keyboard focus from the toolbar to that region in the overlay (making it the current region), so you can nudge, resize or rotate it with the keyboard.

URL and pasted imports and edits to them last only until anno closes or the page reloads. Ordinary local regions continue to save in the browser; undo history is session-only while imports are present. New regions drawn inside an import also belong to that session, and saved regions cannot be nested inside a session-only region. Export the combined annotations to keep them. The data's target identifiers must match the current page; unmatched targets are reported. URLs resolve relative to the page, are fetched without credentials, and require CORS permission and a page Content Security Policy that permits the connection.

## Add anno to your page

To load anno directly, add this script tag after the content you want to annotate, just before `</body>`:

```html
<script src="https://tonyfast.github.io/anno/bookmarklet.js"></script>
```

Anno starts in edit mode. Use **⌖ Pick** to select an element; unrelated images are not attached automatically. You can also host the built `dist/bookmarklet.js` yourself and change the `src` to its URL. The page's Content Security Policy must allow the script's origin.

To open published annotations in reading mode, add `data-anno-mode="read"` and `data-anno-src`:

```html
<script src="https://tonyfast.github.io/anno/bookmarklet.js"
        data-anno-mode="read" data-anno-src="annotations.json"></script>
```

The JSON URL is resolved relative to the page. It must be accessible without credentials, and cross-origin requests need CORS permission. See [Publishing annotations for readers](#publishing-annotations-for-readers) for how to create the JSON.

Alternatively, embed anno's exported JSON in a separate, non-executing script and reference its ID with `data-anno-json`:

```html
<div id="artwork">Your image or other content</div>
<script type="application/json" id="annotations">
{
  "images": [{
    "src": "container:#artwork",
    "tag": "div",
    "regions": [{
      "shape": "rect", "role": "note", "label": "A detail",
      "x": 0.1, "y": 0.2, "w": 0.5, "h": 0.4, "children": []
    }]
  }]
}
</script>
<script src="https://tonyfast.github.io/anno/bookmarklet.js"
        data-anno-mode="read" data-anno-json="annotations"></script>
```

Place the JSON script before anno's script; `data-anno-json` is an element ID, not a URL or CSS selector. When embedding arbitrary JSON, replace `<` inside the JSON with `\u003c` so text such as `</script>` cannot end the script element. Use either `data-anno-json` or `data-anno-src`, not both. `window.__anno_data__` remains supported and takes precedence over either source. Invalid input or a failed fetch is reported and anno does not start.

## Where it won't work

The bookmarklet runs inside someone else's page, so that page and your browser can block it.

- **CSP `script-src`:** many sites (for example GitHub, banks and many news and SaaS sites) refuse the externally hosted `bookmarklet.js`.
- **CSP and `javascript:` URLs:** on some sites the bookmark itself is blocked. Managed or locked-down browsers can disable `javascript:` URLs entirely.
- **Trusted Types:** sites that require them can reject the markup anno builds for its toolbar and reader.
- **Mobile browsers:** Android Chrome only runs a bookmarklet typed into the address bar, and iOS needs a workaround to add one.
- **Frames and shadow DOM:** content inside cross-origin iframes or closed shadow roots can't be picked or annotated.
- **Load URL and other network access:** the CSP `connect-src` rule and CORS apply, so a URL must be allowed by the page and, across origins, by the server.
- **Single-page apps:** a site that re-renders its DOM can remove the overlay or change the target. Use **Reassign to element…** and extra `selectors` to re-attach.
- **Storage:** private-browsing modes and some embedded webviews limit IndexedDB and `localStorage`, so saved work may not persist. Export to keep it.

Workarounds: add the script tag yourself on a page you control (see above), export and import anno JSON (this works everywhere), or use a browser extension or a separate viewer, which are not bound by the page's CSP. If you build live collaboration on top (for example Yjs over WebRTC), expect more limits: `connect-src` can block the signaling server, some policies and corporate networks block WebRTC (a TURN server helps), and an HTTPS page needs a `wss://` signaling URL.

## Reading mode

Reading mode shows the annotations without any editing tools, so people can read them the way that suits their device:

- **Start it** with the **anno (reading)** bookmark, the **👓 Read** button in the toolbar, `window.__anno__.setMode("read")`, or by loading the script with `data-anno-mode="read"` (or `<html data-anno-mode="read">`). **✎ Edit** in the reader bar switches back.
- **Mouse:** hover a shape to see its label (and its parents' labels) and a light highlight. **Touch:** tap a shape to pin its label; tap again to unpin. **Keyboard:** Tab through the shapes in outline order; the focused shape shows its label, **Alt+arrows** jump to its parent, child and siblings, **Enter** or **Space** pins, **Esc** unpins. Nothing can be drawn, moved or deleted, and nothing is saved.
- **Screen readers:** every shape keeps its ARIA role and name, nested in the page's accessibility tree. The wrapper layer has no role or name in reading mode, so only the shapes are announced. The reader bar shows the path of the shape you are on ("Scene › The sun › Core, note, level 3") and announces it when you pin one. **☰ Contents** lists all annotations as a nested list; choosing one scrolls to it, focuses it and shows its label.
- **Display settings:** outlines switch to real outlines in forced-colors / high-contrast modes, and scrolling respects the reduced-motion setting. **Hide** shows the page underneath without the annotations.
- **Export:** the reader bar also offers the same export and copy format selectors, download and **Copy** controls as edit mode. Show the annotations before exporting HTML or SVG, which need the layer dimensions.

### Publishing annotations for readers

Annotations you draw are saved in your own browser, so to let other people read them, publish them:

1. Select **JSON** and click **Export**, then save the downloaded file as, say, `annotations.json` next to your page.
2. Load the script from your page (host `bookmarklet.js` yourself, or use the one on this project's site) with the data and mode on the tag:

```html
<script src="https://tonyfast.github.io/anno/bookmarklet.js"
        data-anno-mode="read" data-anno-src="annotations.json"></script>
```

Entries are matched to the page's images by their exported `src` (containers by `container:<css path>`); reused data must reference matching elements on the new page. Targets with published regions are attached automatically; unrelated images are not. The supported input is anno's own JSON, not COCO JSON or other export formats. Reading mode prefers published data; edit mode prefers that browser's saved annotations, then published data.

Region coordinates are fractions of their parent. For inline SVGs with a `viewBox`, they are relative to the rendered viewBox, not any surrounding letterboxing, so annotations follow the artwork as the SVG resizes. Cropped viewBoxes are clipped to the SVG viewport. Annotations made with older versions on an already letterboxed SVG may need to be adjusted and exported again; those older coordinates were relative to the entire SVG element. Rotated or skewed SVGs still use the element's bounding box.

## Use

- Click **⌖ Pick** and choose an image or another element, then drag on it to draw a region. Drawing inside a region nests the new one.
- **Pie wedges:** choose **◔ Wedge** and choose its drawing parent: **Target root** for adjacent slices, or **Selected region** to nest inside the selected region. Drag from the pie's center to the first arc endpoint and release; move to the other boundary and click to finish. Press **Esc** to cancel. The initial circle is limited to the chosen parent's box; a status message indicates when its radius is limited. Click the first ray again to make a full circle. Try it on the [pie chart example](samples/pie/).
- Adjust a wedge using the two round endpoint handles or the **Start angle°** and **Sweep angle°** fields in the Table. Angles start at the top and increase clockwise; sweep must be greater than 0 and no more than 360°. Box fields can stretch a wedge into an ellipse, for which angles use the normalized ellipse. A wedge clips its children's visible content to its sector, while children remain available in the outline and plain-text reading view.
- Type a label and press Enter. Double-click a region to relabel it.
- Each region's **Text / HTML** selector in the table or outline chooses how its label is interpreted. Text is the default. For HTML, enter markup such as `A <strong>bright</strong> star`; anno renders only the formatting tags `b`, `strong`, `i`, `em`, `u`, `s`, `del`, `ins`, `sub`, `sup`, `code`, `mark`, `small`, `span`, and `br`. Attributes, links, media, scripts, styles, and other unsupported markup are removed when rendering. HTML and HTML overlay exports also use sanitized markup; accessible names, the reader contents, SVG, COCO, and CVAT use plain text. JSON stores the original label and `"labelFormat": "html"` so it can be edited again: treat that raw JSON as untrusted and sanitize it before rendering elsewhere. Existing labels without `labelFormat` remain plain text.
- On-image edit labels grow when the anno toolbar is narrower than half the viewport, up to twice their normal size. This is a layout-based approximation for zoomed-out pages, not a browser zoom measurement. While editing, the label can extend beyond a small region so its text is easier to read.
- Click a region to select it; Delete removes it.
- **Resize a shape on the image:** the current region is resizable with CSS `resize: both`. Click it (or focus its row) and drag the grip in its bottom-right corner. The new size is read back into the model, the X/Y/W/H fields and the JSON. While a region is current its label sits inside its top-left corner, and it can't grow past its parent.
- The current region (the last one whose field you edited, or that you clicked) is marked `aria-current="true"` on its table row and on the image. Buttons and tick boxes don't change it.
- **Outline:** below the collapsed Table section, the regions also appear as editable nested lists. Each item has a label, a role select, a level number, and ← → ▲ ▼ + ✕ buttons (outdent, indent under the item above, move among siblings, add a nested region, remove). Keyboard: **Enter** in a label adds a sibling after it (Shift+Enter for a new line), **Alt+Up/Down** moves focus to the same column (label, role, level or button) in the row above or below, **Alt+Shift+Up/Down** moves the item among its siblings. Use the ← → buttons to outdent or indent. Edits stay in sync with the table, the image and the JSON.
- **Attach to any element:** click **⌖ Pick**, hover any element (a dashed outline shows what you'd get), press **↑** / **↓** (or `[` / `]`) to move to the parent or back to the child, then click or press **Enter** to attach; **Esc** cancels. The overlay covers the selected element, including a container's contents and any scrolled content, so a region can span many images. Elements marked `data-anno` or `data-anno-regions` and targets with published regions are attached automatically; picked elements are remembered per page and reattached on the next visit. **Detach** (in the Outline) removes one; **Undo detach** (or Undo / Ctrl+Z at the start of history) reattaches it with its regions. If no targets are attached, anno starts in Pick mode. Attaching or detaching starts a fresh history (undoing a detach does too). While the overlay is visible it sits over the target's own links and buttons; hide it with 👁 to use the page.
- **Containers:** **▣ Container** in the toolbar adds a box-less top-level container; the ▣ button on an outline item nests one inside it. A container spans its parent, has a role (`main`, `feed`, `list`…) and an optional label, and only groups what is inside it, so one overlay can hold several side by side, each with its own children (`"shape": "container"` in the JSON). Containers are transparent to the pointer; select one in the outline, then drag to draw a region inside it. COCO and CVAT exports skip containers (their children are kept); HTML and SVG exports keep them as grouping elements.
- **Move a region by dragging:** the current region has a **✥** handle in its top-right corner. Drag the handle, or drag the region's edge (a few pixels inside its outline), to move it; **Alt-drag** anywhere moves any region (and makes it current). It stays inside its parent, its children move with it, and the X/Y fields and saved data update. Dragging the interior of a region still draws a nested region.
- **Navigate the nesting with the keyboard:** on a focused region, **Alt+Up** goes to its parent, **Alt+Down** to its first child, and **Alt+Left/Right** to the previous/next sibling. (Tab also steps through all regions in order.)
- **Keyboard on the image:** every region is a tab stop, in outline order (parent, then its children). Focusing one makes it the current region and shows a focus ring. While one is focused: **arrow keys** move it 1% of its parent, **Shift+arrows** resize it by 1%, **Enter** (or F2) edits its label, and **Delete** removes it.
- **Undo / redo / history:** every change to the regions is recorded. Use the ↶ / ↷ toolbar buttons, or Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Ctrl+Y). Inside a text field, the browser's own undo handles typing. The **History** list under the outline shows each state, newest first, with a time and a summary (added, removed, label, moved or resized, reordered, nesting); click one to roll back (or forward) to it. Making a new change after undoing discards the undone states. Quick runs of typing or resizing merge into one step; up to 100 states are kept for the session (the history is saved with the page and comes back after a reload).
- **Duplicate** a row with ⧉: the copy (with its children) follows the original, nudged 3% so it is visible. It works on any row, without selecting anything, and leaves the current region alone.
- **Bulk edit:** tick rows with their checkboxes (Shift-click ticks a range; **Select all** ticks everything). A bar appears under the table with Shape, Role, Level, Label and X/Y/W/H fields; fill in only the ones to change, then **Apply** (or press Enter). The bar also has **Duplicate**, **Delete** and **Clear**. If a parent and its children are all ticked, Duplicate copies the parent once, with its children.
- Move the toolbar by dragging its ⠿ grip, or focus the grip and use the arrow keys (Shift for bigger steps). It stays on screen and its position is remembered.
- Resize it with the ◢ handle in its bottom-right corner (drag, or focus it and use the arrow keys; Shift for bigger steps). Double-click the handle or press Enter on it to reset. The table scrolls inside; the size is remembered.
- The table has three views, chosen with the **View** buttons under it (Auto / Wide / Narrow / Compact; remembered): **Wide** (table), **Narrow** (each row becomes a card with its label and X/Y/W/H below), and **Compact** (cards with shape and label only). **Auto** switches between wide and narrow when the toolbar is resized below about 860px.
- Each region has an ARIA **Role** (a select in the table, grouped into General, Landmarks such as `main`, `navigation`, `banner`, `complementary`, `contentinfo`, `form`, `search` and `region`, Document structure such as `article`, `heading`, `list`, `blockquote`, `term` and `separator`, Table structure, and Other). New regions default to `presentation`; previously saved roles are unchanged, and older seed data without a role defaults to `group`. The role is set on the region in the page and included in JSON (`heading` also gets `aria-level` from its nesting level). Seeds can set `"role"` too.
- Each row shows its **Level**: the nesting depth (1 = top level). Regions can be nested up to 6 levels deep; drawing on a level-6 region adds a sibling at level 6, and **+** is disabled there. Edit it (number input, Enter or arrow keys to apply) to re-nest the region, with its children, to any level from 1 to 6 (less if the region has children, so its deepest child stays within 6). If the level is deeper than the row above allows, empty wrapper regions fill the gap. The region keeps its place on the image where it fits inside the new parent. Promoting a region places it after its old parent, so its row may move below its former siblings. Regions also carry `data-anno-level` in the DOM.
- You can pre-seed an element with `data-anno-regions='[{"shape":"rect","x":0,"y":0,"w":1,"h":1,"label":"…","children":[…]}]'` (fractions of the parent); saved annotations win unless `data-anno-persist="false"` is set, which also disables saving. A wedge adds `"shape":"wedge","startAngle":0,"sweepAngle":90` to its full-ellipse box. The install page's example is seeded this way.
- A collapsed **Table** section under the toolbar (click its summary to open it) holds a table of every region. Its shape (select), label (textarea), and X/Y/W/H box (numbers, % of the parent) fields edit the region live; box values are clamped to stay inside the parent. Each row has **+** (add a nested region) and **✕** (remove it and its children); **+ Add region** adds a top-level region. Focusing a row selects the region.
- Reorder rows among their siblings by dragging the ⠿ handle onto another row, or with the ▲/▼ buttons next to it (keyboard-friendly), or Up/Down on the handle, or Alt+Up/Down from any field in the row. Order is stacking order: later regions sit on top and win hit-testing.
- **Export:** choose HTML, HTML overlay, JSON, COCO JSON, CVAT XML, or SVG and click **Export** to download. To copy it instead, choose **Data URI** (the default) or **Raw text** in the copy format selector and click **Copy**. If clipboard access is denied, the selected representation appears in a selectable field for manual copying. Long data URIs may exceed destination or browser limits. JSON exports nested regions as fractions (0–1) of their parent. HTML is a static reading view: its layers fill their parent container and preserve the original aspect ratio, nested roles, labels, heading levels, and parent-relative region outlines. HTML overlay contains the transparent annotation layers without the artwork, for layering over the original content. Wedges use their sector for pointer targeting; other semantic regions occupy their full rectangular boxes for touch, including ellipse corners. Nested or later overlapping regions take priority. Presentation regions are not screen-reader touch targets or tab stops: their label text and children remain accessible without adding group semantics. Roles that prohibit accessible names retain their labels as text content instead. SVG contains nested groups, rectangles, ellipses, wedge paths and text. HTML and SVG reference image URLs rather than embedding images; SVG and full HTML show non-image layers as blank boxes. Labels may be visually clipped, but HTML retains their complete text for assistive technology.
- HTML overlay exports an HTML fragment, not a document: one self-styled layer element per annotated target, with no image, stylesheet, or page wrapper. Choose **Raw text** to copy the markup for pasting. Place each layer over its corresponding artwork using the host page's layout; the layer fills its parent width and retains its exported aspect ratio.
- COCO and CVAT export annotated images only. Nested boxes are converted to intrinsic image pixel coordinates and flattened, labels become categories (empty labels become `(unlabeled)`), and ellipses and wedge arcs are approximated at 64 segments per full revolution. Children are intersected with wedge ancestors. Export reports an error if a child is entirely clipped, a clipped polygon has holes, or CVAT would need disconnected polygons for one region. Role and nesting are not preserved. Image files are not included; use the matching image filenames when importing. Layers that cannot be represented accurately, such as containers, unloaded images, padded images or cropped/letterboxed images, are listed for confirmation before they are omitted. Duplicate image filenames must be resolved before exporting.
- **Storage:** annotations are saved in the browser's **IndexedDB** (database `anno`), one record per page (URL without the `#fragment`) and per element or container on it (its source URL, else its `id`, else its tag, with `~1`, `~2`… for repeats; picked containers by CSS path), plus that page's undo history and picked containers. Sizes and positions are saved as soon as you change them, and everything comes back when you revisit the page. Data saved by versions that used `localStorage` is no longer migrated; if IndexedDB is unavailable, anno falls back to `localStorage`. Elements with `data-anno-persist="false"` are not saved (and if none are, the history isn't either). `window.__anno__.forgetPage()` deletes everything saved for the current page.

## Layout

- `src/bookmarklet.js`: the entry point (editor UI, outline, history, reader, import and pick flows)
- `src/storage.js`, `published.js`, `targets.js`, `model.js`, `labels.js`, `roles.js`, `dom.js`, `constants.js`, `state.js`: storage, published input, target identification and selectors, region model, sanitized labels, roles, DOM helpers, constants and shared layers
- `src/export.js`: HTML, JSON, COCO, CVAT and SVG exporters
- `src/templates.js`: toolbar and reader markup and styles
- `src/install.html`: install page template
- `build.mjs`: bundles the modules with esbuild into one minified `dist/bookmarklet.js`, builds the loader bookmark and writes `dist/`
- `test/`: `pixi run npm test` (pure modules are imported directly)

## Tags

Each region can carry free-form **tags** (comma separated in the table and outline). They are saved with the region, appear in the reader contents, and are exported as `"tags": [...]` in anno JSON and COCO annotations, `data-anno-tags` on HTML and SVG regions, and a `tags` attribute on CVAT boxes and polygons. Tags never change roles or accessible names.

## Deploy

Pushing to `main` builds the site and publishes `dist/` to GitHub Pages (`.github/workflows/pages.yml`).
