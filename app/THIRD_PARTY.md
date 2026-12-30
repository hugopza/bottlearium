# Third-party components of the label reader

The reader runs entirely in the browser. Everything is served from the app's own origin.

| Component | Use | Licence | Source |
| --- | --- | --- | --- |
| onnxruntime-web and onnxruntime-common 1.31.1 (Microsoft) | Model runtime (WebAssembly) | MIT | https://github.com/microsoft/onnxruntime |
| PP-OCRv5_mobile_det (PaddlePaddle), revision `e6f4fa85` | Finds text in the photo | Apache-2.0 | https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx |
| latin_PP-OCRv5_mobile_rec (PaddlePaddle), revision `89d3a50e` | Reads the text | Apache-2.0 | https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx |

The models are not stored in this repository. `npm run models` downloads them into `public/models/` and checks their
SHA-256. `dict.json` is generated from the recognizer's `inference.yml`.

Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0
