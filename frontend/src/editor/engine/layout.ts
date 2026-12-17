/**
 * Vertical page-stack layout. Pure functions so virtualisation and scroll-to-page can be unit tested.
 */
export interface PageBox {
  id: string
  width: number
  height: number
}

export type SpreadSide = 'single' | 'left' | 'right'

export interface PageSlot {
  id: string
  /** Top of the page's chrome header, in scroll-content px. */
  top: number
  /** Top of the artboard itself (below the header). */
  artboardTop: number
  /** Artboard size in CSS px (page size x zoom). */
  width: number
  height: number
  /** Bottom of the artboard. */
  bottom: number
  /** Total width of the row holding this slot (for paired spreads); defaults to `width`. */
  rowWidth?: number
  /** Horizontal offset inside the row (0 for single or left page). */
  offsetX?: number
  spreadSide?: SpreadSide
}

export interface SpreadRow {
  key: string
  indices: number[]
}

export interface StackLayout {
  slots: PageSlot[]
  contentHeight: number
  contentWidth: number
  rows?: SpreadRow[]
}

export interface StackMetrics {
  /** Space above the first header and below the last page. */
  padding: number
  /** Gap between the bottom of a page and the next header. */
  gap: number
  /** Height of the per-page chrome header. */
  header: number
  /** Horizontal padding of the scroll content. */
  sidePadding: number
}

export const DEFAULT_METRICS: StackMetrics = { padding: 40, gap: 28, header: 40, sidePadding: 64 }

export function computeStack(pages: readonly PageBox[], zoom: number, metrics: StackMetrics = DEFAULT_METRICS): StackLayout {
  let y = metrics.padding
  let maxW = 0
  const slots: PageSlot[] = []
  for (const page of pages) {
    const width = page.width * zoom
    const height = page.height * zoom
    const top = y
    const artboardTop = top + metrics.header
    slots.push({ id: page.id, top, artboardTop, width, height, bottom: artboardTop + height })
    maxW = Math.max(maxW, width)
    y = artboardTop + height + metrics.gap
  }
  return {
    slots,
    contentHeight: y - metrics.gap + metrics.padding + 56 /* room for the "add page" row */,
    contentWidth: maxW + metrics.sidePadding * 2,
  }
}

export interface SpreadLayoutOptions {
  /** Keep page 1 standalone (cover), pairing [2|3], [4|5]… Default `false` ([1|2], [3|4]…). */
  firstPageSingle?: boolean
  /** Visual gap in px between left and right pages in a spread row. */
  spineGap?: number
}

/** Pairs pages into side-by-side spread rows while keeping each page an independent artboard. */
export function computeSpreadLayout(
  pages: readonly PageBox[],
  zoom: number,
  metrics: StackMetrics = DEFAULT_METRICS,
  options: SpreadLayoutOptions = {},
): StackLayout & { rows: SpreadRow[] } {
  const firstPageSingle = options.firstPageSingle ?? false
  const spineGap = options.spineGap ?? 2
  const rows: SpreadRow[] = []
  let i = 0
  if (firstPageSingle && pages.length > 0) {
    rows.push({ key: pages[0].id, indices: [0] })
    i = 1
  }
  while (i < pages.length) {
    if (i + 1 < pages.length) {
      rows.push({ key: `${pages[i].id}-${pages[i + 1].id}`, indices: [i, i + 1] })
      i += 2
    } else {
      rows.push({ key: pages[i].id, indices: [i] })
      i += 1
    }
  }

  let y = metrics.padding
  let maxRowW = 0
  const slots: PageSlot[] = new Array(pages.length)
  for (const row of rows) {
    const top = y
    const artboardTop = top + metrics.header
    if (row.indices.length === 1) {
      const idx = row.indices[0]
      const width = pages[idx].width * zoom
      const height = pages[idx].height * zoom
      const bottom = artboardTop + height
      slots[idx] = { id: pages[idx].id, top, artboardTop, width, height, bottom, rowWidth: width, offsetX: 0, spreadSide: 'single' }
      maxRowW = Math.max(maxRowW, width)
      y = bottom + metrics.gap
    } else {
      const [li, ri] = row.indices
      const lw = pages[li].width * zoom
      const lh = pages[li].height * zoom
      const rw = pages[ri].width * zoom
      const rh = pages[ri].height * zoom
      const rowWidth = lw + spineGap + rw
      const rowHeight = Math.max(lh, rh)
      const bottom = artboardTop + rowHeight
      slots[li] = { id: pages[li].id, top, artboardTop, width: lw, height: lh, bottom, rowWidth, offsetX: 0, spreadSide: 'left' }
      slots[ri] = { id: pages[ri].id, top, artboardTop, width: rw, height: rh, bottom, rowWidth, offsetX: lw + spineGap, spreadSide: 'right' }
      maxRowW = Math.max(maxRowW, rowWidth)
      y = bottom + metrics.gap
    }
  }

  return {
    slots,
    rows,
    contentHeight: pages.length > 0 ? y - metrics.gap + metrics.padding + 56 : metrics.padding * 2 + 56,
    contentWidth: maxRowW + metrics.sidePadding * 2,
  }
}

/**
 * Left edge of a page's artboard in scroll-content px, for a viewport `viewportWidth` px wide. Pages of any size
 * share one centre line: the content is as wide as the widest page (or spread row) plus padding (or the viewport,
 * when that is wider) and every row is centred in it.
 */
export function slotLeft(layout: StackLayout, slot: PageSlot, viewportWidth: number): number {
  const rowWidth = slot.rowWidth ?? slot.width
  return Math.max(0, (Math.max(layout.contentWidth, viewportWidth) - rowWidth) / 2) + (slot.offsetX ?? 0)
}

/** Ids of pages whose artboard intersects `[scrollTop - overscan, scrollTop + viewportH + overscan]`. */
export function visiblePageIds(layout: StackLayout, scrollTop: number, viewportH: number, overscan = 0): string[] {
  const lo = scrollTop - overscan
  const hi = scrollTop + viewportH + overscan
  return layout.slots.filter((s) => s.bottom >= lo && s.top <= hi).map((s) => s.id)
}

/** The page that owns the viewport centre, or the closest one. */
export function pageAtViewportCenter(layout: StackLayout, scrollTop: number, viewportH: number): string | null {
  if (layout.slots.length === 0) return null
  const probe = scrollTop + viewportH / 2
  let best = layout.slots[0]
  let bestDist = Infinity
  for (const s of layout.slots) {
    const dist = probe < s.top ? s.top - probe : probe > s.bottom ? probe - s.bottom : 0
    if (dist < bestDist) {
      best = s
      bestDist = dist
      if (dist === 0) break
    }
  }
  return best.id
}

export interface CanvasWindow {
  /** Offset of the window inside the artboard, CSS px (may be negative: the window overhangs the page). */
  x: number
  y: number
  width: number
  height: number
}

/**
 * The part of an artboard a live canvas element actually covers. A canvas the size of the whole artboard
 * would explode at high zoom (a 1080px page at 800 % is 8640 CSS px square), so the live canvas covers
 * only the visible region plus `overscan`, always including a `bleed` margin around the page so
 * selection handles that hang outside the page stay visible.
 *
 * `visible` is the viewport rectangle expressed in artboard coordinates (CSS px).
 */
export function computeCanvasWindow(
  artboard: Size2,
  visible: { x: number; y: number; width: number; height: number },
  overscan: number,
  bleed: number,
): CanvasWindow {
  const minX = -bleed
  const minY = -bleed
  const maxX = artboard.width + bleed
  const maxY = artboard.height + bleed
  const x0 = Math.max(minX, Math.floor(visible.x - overscan))
  const y0 = Math.max(minY, Math.floor(visible.y - overscan))
  const x1 = Math.min(maxX, Math.ceil(visible.x + visible.width + overscan))
  const y1 = Math.min(maxY, Math.ceil(visible.y + visible.height + overscan))
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }
}

interface Size2 {
  width: number
  height: number
}

/** True when `inner` is fully inside `outer`. */
export function windowContains(outer: CanvasWindow, inner: { x: number; y: number; width: number; height: number }): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  )
}
