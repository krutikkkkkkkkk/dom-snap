# dom-snap

Capture any DOM element as PNG/JPEG/WebP/SVG with full style preservation.

- Preserves computed CSS (including gradients, filters, transforms)
- Supports ::before/::after pseudo-elements
- Inlines external images and @font-face as data URIs (where CORS allows)
- Scaling for retina-quality exports
- Framework-agnostic, Promise-based API
- SSR-safe imports (runtime checks)

## Installation

```sh
npm install dom-snap
# or
pnpm add dom-snap
# or
yarn add dom-snap
```

## Quick start

```ts
import { toBlob } from "dom-snap";

const el = document.getElementById("capture");
const blob = await toBlob(el!, {
  format: "png",        // "png" | "jpeg" | "webp" | "svg"
  scale: 2,              // retina export
  background: "auto",   // fill body background behind element; or pass a CSS value or an element
  includeFonts: true,
  includePseudo: true,
});

// Download
const url = URL.createObjectURL(blob);
const a = document.createElement("a");
a.href = url; a.download = "capture.png";
document.body.appendChild(a); a.click(); document.body.removeChild(a);
URL.revokeObjectURL(url);
```

## API

All functions are async and run only in the browser.

- `toSvg(element, options): Promise<string>`
  - Returns an SVG string with embedded XHTML + inlined styles and assets.
- `toCanvas(element, options): Promise<HTMLCanvasElement>`
  - Renders the element into a canvas via SVG foreignObject.
- `toDataURL(element, options): Promise<string>`
  - Returns a data URL for the requested format.
- `toBlob(element, options): Promise<Blob>`
  - Returns a Blob for the requested format.
- `captureElement(element, options): Promise<HTMLCanvasElement>`
  - Back-compat alias for `toCanvas`.

### Options

```ts
interface CaptureOptions {
  format?: "png" | "jpeg" | "webp" | "svg";
  scale?: number;           // default 1
  quality?: number;         // 0..1 for jpeg/webp (default 0.92)
  background?: "auto" | string | HTMLElement; // background fill
  includeFonts?: boolean;   // default true
  includePseudo?: boolean;  // default true
  crossOrigin?: "anonymous" | "use-credentials";
}
```

## Usage details

- Background handling
  - `background: "auto"` pulls the page body's computed background. You can also pass a CSS background value or an element to sample from.
- Fonts
  - The library collects `@font-face` rules from accessible stylesheets. Cross-origin stylesheets must allow CORS; otherwise, font embedding may be skipped.
- Images
  - `url(...)` in CSS and `<img>` sources are fetched and inlined as data URIs when allowed by CORS.
- Pseudo-elements
  - `::before` and `::after` are applied via a scoped CSS injected into the cloned tree.

## SSR

The package exports are SSR-safe; functions throw a clear error if called outside the browser. Import normally in frameworks (Next.js, SvelteKit, etc.) and call in client-side code paths.

## Limitations

- Very large nodes may require a lot of memory when converting SVG to Canvas. Consider reducing `scale`.
- Cross-origin restrictions may prevent inlining some assets; in those cases originals are kept where possible.
- Complex filter chains referencing external `<defs>` are left intact (e.g., `url(#id)`), which must be present in the computed DOM.

## License

MIT

## Recipes

### React (client component)

```tsx
import React, { useRef } from "react";
import { toBlob } from "dom-snap";

export function CardCapture() {
  const ref = useRef<HTMLDivElement>(null);

  const onDownload = async () => {
    if (!ref.current) return;
    const blob = await toBlob(ref.current, { format: "png", scale: 2, background: "auto" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "card.png"; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div ref={ref} style={{ padding: 16, background: "white", borderRadius: 12 }}>
        Hello DOM Snapshot! 🎨
      </div>
      <button onClick={onDownload}>Download</button>
    </div>
  );
}
```

### Next.js (App Router)

```tsx
"use client";
import { toBlob } from "dom-snap";
import { useRef } from "react";

export default function Page() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div>
      <div ref={ref} className="p-4 rounded-xl bg-white">Card</div>
      <button
        onClick={async () => {
          if (!ref.current) return;
          const blob = await toBlob(ref.current, { format: "webp", scale: 2, background: "auto" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a"); a.href = url; a.download = "card.webp"; a.click(); URL.revokeObjectURL(url);
        }}
      >
        Download
      </button>
    </div>
  );
}
```

### Vue 3

```vue
<template>
  <div>
    <div ref="box" class="p-4 rounded-xl bg-white">Card</div>
    <button @click="download">Download</button>
  </div>
  
</template>

<script setup lang="ts">
import { ref } from "vue";
import { toBlob } from "dom-snap";

const box = ref<HTMLElement | null>(null);

async function download() {
  if (!box.value) return;
  const blob = await toBlob(box.value, { format: "jpeg", quality: 0.95, scale: 2, background: "auto" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = "card.jpg"; a.click(); URL.revokeObjectURL(url);
}
</script>
```

### Vanilla ESM in the browser

```html
<script type="module">
  import { toBlob } from "/node_modules/dom-snap/dist/index.js";

  const el = document.getElementById("capture");
  document.getElementById("save").addEventListener("click", async () => {
    const blob = await toBlob(el, { format: "png", scale: 2, background: "auto" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "capture.png"; a.click(); URL.revokeObjectURL(url);
  });
  
</script>
```

Tips
- For gradients or page-level backgrounds, set `background: "auto"`.
- For server frameworks, call the API only on the client (e.g., inside effects/handlers or client components).
- If a font or image fails to inline due to CORS, the capture still proceeds with available styling.
