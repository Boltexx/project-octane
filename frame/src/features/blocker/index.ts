export { default as BlockerShield } from "./components/BlockerShield.svelte";
export { default as HidingBar } from "./components/HidingBar.svelte";
export const loadProtectionBar = () => import("./components/ProtectionBar.svelte");
export { hideElements, toggleSiteProtection } from "./lib/site-commands";
