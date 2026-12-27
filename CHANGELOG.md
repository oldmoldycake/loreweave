# Changelog

## [2.0.0](https://github.com/oldmoldycake/loreweave/compare/v1.10.0...v2.0.0) (2026-12-27)


### ⚠ BREAKING CHANGES

* **storage:** media in the bundled MinIO has to be copied to the new storage once (see "Upgrading from MinIO" in the README). In the Helm chart (now 3.0.0), minio.* is renamed to storage.*, minio.storage.* to storage.persistence.*, and secrets.minioSecretKey to secrets.storageSecretKey; the chart refuses to render with the old names.
* **maps:** replace the pin routes with map features

### Features

* **entities:** Territory list on the entity page ([120e511](https://github.com/oldmoldycake/loreweave/commit/120e511fc6f07fa2aca42873c14fad45fc361d05))
* **maps:** draw state machine, one tool, gesture picks the mode ([40c6c5e](https://github.com/oldmoldycake/loreweave/commit/40c6c5e0dc30f46210ed3b1980066da90eb15ca8))
* **maps:** drawing, snapping and border borrowing in the viewer ([5fb89f4](https://github.com/oldmoldycake/loreweave/commit/5fb89f4d6b6594680da57f05ee2dd117b992a159))
* **maps:** editor sidebar with tool row and group tree ([a46439b](https://github.com/oldmoldycake/loreweave/commit/a46439b413e1a1af920a8bfbe0e43bde162c5d56))
* **maps:** feature + group schemas at the API boundary ([caf0a32](https://github.com/oldmoldycake/loreweave/commit/caf0a321a6e89e9f994029d53f5fdf161fd9b267))
* **maps:** feature inspector replaces the pin editor ([bb3222a](https://github.com/oldmoldycake/loreweave/commit/bb3222a6d948f3d8522f5548fc7a5d5dd67e8810))
* **maps:** map_features + map_feature_groups schema and pin migration ([6a48033](https://github.com/oldmoldycake/loreweave/commit/6a4803348c304c9ba42a5bcd2830cd11be69e1d1))
* **maps:** pure geometry + style validation for map features ([8bead53](https://github.com/oldmoldycake/loreweave/commit/8bead53ad8d6c6528508065d4aff1234a3176efc))
* **maps:** pure geometry library for drawing and hit-testing ([0323532](https://github.com/oldmoldycake/loreweave/commit/0323532cd03ed2170fffc12808811143ee069aa4))
* **maps:** replace the pin routes with map features ([f359685](https://github.com/oldmoldycake/loreweave/commit/f359685a6f4a6eea51fe543b7f0e19ecdc45e64a))
* **maps:** shapes on the canvas, with JS hit-testing and draw gestures ([5851e47](https://github.com/oldmoldycake/loreweave/commit/5851e475bbd597c7ef7c4e8c3aed2b3331bcfd28))
* **maps:** world-scoped map feature groups ([8267e02](https://github.com/oldmoldycake/loreweave/commit/8267e021211d87dddbcdcdb1179aea5e38cd7237))
* **maps:** world-space SVG layer with border-weighted regions ([895833d](https://github.com/oldmoldycake/loreweave/commit/895833d3eb0a8ecbfd21bacd65569752809892eb))
* **public:** map feature groups and the third visibility rule ([2e98ddb](https://github.com/oldmoldycake/loreweave/commit/2e98ddb45b723bff4bd873f624e7c5765d65a448))
* **public:** regions, paths and labels on the published map ([3520040](https://github.com/oldmoldycake/loreweave/commit/35200404895bd90d82efc3cde09e5b287d33fb91))
* **storage:** replace MinIO with VersityGW ([32af565](https://github.com/oldmoldycake/loreweave/commit/32af5657500e631ecde6f605defe8ef6993686fc))


### Bug Fixes

* **api:** check access and size before reading request bodies ([db6e0cd](https://github.com/oldmoldycake/loreweave/commit/db6e0cd2d9ea1f8648fc33d3fdf13f214d88cd68))
* **api:** stop forged addresses from dodging the rate limits ([51ace53](https://github.com/oldmoldycake/loreweave/commit/51ace53f10471755af1f15202c53b0e038cca0e2))
* **auth:** update Authlib and refuse bad ID tokens cleanly ([0720c8f](https://github.com/oldmoldycake/loreweave/commit/0720c8f175c939dc82bc0cc35247fbff89e86dcd))
* harden uploads and login, and update vulnerable dependencies ([c0c8032](https://github.com/oldmoldycake/loreweave/commit/c0c803289f0871747ce4620d42078991638a9ecb))
* **maps:** a drawing tool draws over pins instead of selecting them ([ce6aec3](https://github.com/oldmoldycake/loreweave/commit/ce6aec3645f6b2f544ef996185a859ce64b700e3))
* **maps:** a newly created group appears in the tree immediately ([9c862bb](https://github.com/oldmoldycake/loreweave/commit/9c862bb2ccf55e82744d7005e4957a85e0bdf6e6))
* **maps:** a pin drag also yields to drawing, not just a pin click ([6c1c807](https://github.com/oldmoldycake/loreweave/commit/6c1c807bfabc95edb8b24cc650a6d6555e507ba0))
* **maps:** an emptied number field is untouched, not zero ([655d726](https://github.com/oldmoldycake/loreweave/commit/655d72627a1e9d2336b10652132757cc955a0303))
* **maps:** cap points per ring, rings per region and points per feature ([61cb661](https://github.com/oldmoldycake/loreweave/commit/61cb6618ecdf58d37038ad2902646e0e91abcf41))
* **maps:** deleting a hidden group must not publish its features ([83eb951](https://github.com/oldmoldycake/loreweave/commit/83eb951bb6dad373676413559d8792d22c299079))
* **maps:** honour an explicit sort_order of 0 on group create ([d233a3f](https://github.com/oldmoldycake/loreweave/commit/d233a3f8166969e428d8bff1426d467110e131cb))
* **maps:** only the primary button draws, and a cancelled gesture resets ([4d427a8](https://github.com/oldmoldycake/loreweave/commit/4d427a82bf6df642adb8c13a6e56e08b6e8aff3d))
* **maps:** re-selecting the active tool no longer abandons the draft ([223dc94](https://github.com/oldmoldycake/loreweave/commit/223dc94c997fcdb64e0f8a11e409718f95ce1899))
* **maps:** renaming a group no longer assigns it a colour ([5fe890a](https://github.com/oldmoldycake/loreweave/commit/5fe890aef78fada347ab08b9374683fb6f28ad5e))
* **maps:** switching tools abandons the shape in progress ([8233022](https://github.com/oldmoldycake/loreweave/commit/8233022fbb48bd9db5965559f1f6a3561d9dda27))
* **maps:** the inline-create error does not outlive its form ([7e39bac](https://github.com/oldmoldycake/loreweave/commit/7e39bacebcda048c5d20f58829791ae16bd80084))
* **maps:** the inspector opens on the style the feature actually renders with ([4bee605](https://github.com/oldmoldycake/loreweave/commit/4bee605064e83397edaf0aff0715d861b6993a1e))
* **maps:** tool shortcuts yield to open dropdowns and dialogs ([261bfb9](https://github.com/oldmoldycake/loreweave/commit/261bfb9867525e55fe267855dbebd0d1ebd9a623))
* **maps:** vertex handles are editor-only chrome ([6056a43](https://github.com/oldmoldycake/loreweave/commit/6056a438a3c8cc843f2d23e6ba3a7d3dffcae451))
* **media:** accept multi-picture phone photos and reject damaged images cleanly ([c98531d](https://github.com/oldmoldycake/loreweave/commit/c98531de9165d73196fae873a51f44ca492adb4a))
* **media:** update Pillow to 13 and only parse accepted image formats ([0f00455](https://github.com/oldmoldycake/loreweave/commit/0f00455af30a2f4f6b89561d5ed49ccbdbef2645))
* **public:** legend lists only groups with a visible feature ([4351643](https://github.com/oldmoldycake/loreweave/commit/43516436233cf70ce02c779268885a2f20c4fea1))
* **web:** update react-router, Vite and vulnerable build tools ([e312365](https://github.com/oldmoldycake/loreweave/commit/e312365194a52bde2c27277a7de7f4347339ef5a))


### Performance Improvements

* **maps:** return the created/updated feature without rebuilding the map's list ([a77e214](https://github.com/oldmoldycake/loreweave/commit/a77e214a0d650288739e6c6e22047177bd46fbb8))
* **maps:** stop re-rendering the page on every snap-preview pointermove ([d782892](https://github.com/oldmoldycake/loreweave/commit/d782892db7965ac311acb5d8c2fae9fce4cebfed))
