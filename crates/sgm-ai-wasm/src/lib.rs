//! WebAssembly bindings for the on-device AI. Kept apart from the main editor module because
//! the ONNX runtime is large: the app downloads this module only when the user first asks
//! for an AI feature.

use sgm_ai::BackgroundRemover as Remover;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct BackgroundRemover {
    inner: Remover,
}

#[wasm_bindgen]
impl BackgroundRemover {
    /// Loads a U²-Net ONNX model such as `u2netp.onnx`.
    #[wasm_bindgen(constructor)]
    pub fn new(onnx: &[u8]) -> Result<BackgroundRemover, JsError> {
        Remover::from_onnx(onnx)
            .map(|inner| BackgroundRemover { inner })
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// Returns the same straight RGBA pixels with the background made transparent.
    pub fn remove(&self, width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, JsError> {
        self.inner
            .remove(width, height, rgba)
            .map_err(|e| JsError::new(&e.to_string()))
    }
}
