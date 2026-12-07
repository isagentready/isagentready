/** A `.wasm` import: the Worker bundler uploads the file as a compiled WebAssembly module. */
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
