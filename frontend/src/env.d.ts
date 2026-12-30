/// <reference types="astro/client" />

declare module "*.wasm?module" {
  const wasmModule: WebAssembly.Module;
  export default wasmModule;
}

declare module "*.ttf?inline" {
  const dataUrl: string;
  export default dataUrl;
}
