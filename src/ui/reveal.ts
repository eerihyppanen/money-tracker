/**
 * Scrolls just far enough to show an element; give it `scroll-mb-28` so it clears the tabs at the
 * bottom of a phone screen. Can be a `ref`, to do it once when the element appears. (jsdom, used
 * in tests, has no scrollIntoView.)
 */
export const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' });
