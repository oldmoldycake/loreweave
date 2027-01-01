# Changelog

## [2.3.0](https://github.com/oldmoldycake/loreweave/compare/v2.2.0...v2.3.0) (2027-01-01)


### Features

* give every world its own look, and a full-window page to write on ([6309784](https://github.com/oldmoldycake/loreweave/commit/6309784d6046f4ee20aa1bba64c47b4eef66c41c))


### Bug Fixes

* **auth:** lead to the login again once a session has ended ([f62b041](https://github.com/oldmoldycake/loreweave/commit/f62b041bf40c1d6228e418f203f4c8f8951d399f))
* **calendars:** check access again once the calendars are locked ([d3074ff](https://github.com/oldmoldycake/loreweave/commit/d3074ff7ad3134475904aac11636de940c8f29eb))
* **calendars:** forget a refusal when another calendar is opened ([5674e00](https://github.com/oldmoldycake/loreweave/commit/5674e005692a8d72d9c222b5d54e0e47da5f8c2a))
* **calendars:** keep dates in their month when months change ([eeb1dc6](https://github.com/oldmoldycake/loreweave/commit/eeb1dc6a8b0cf965b4f9848fbd539dfeafc6a91b))
* **calendars:** keep edit times when switching calendars ([e1e1bb0](https://github.com/oldmoldycake/loreweave/commit/e1e1bb0e3465a096b22472976fb18473384ac51e))
* **calendars:** keep every date in place when switching ([ea4c7c2](https://github.com/oldmoldycake/loreweave/commit/ea4c7c2dee98b2744b9ee1857fa5aaff45566d7c))
* **calendars:** keep old versions in their month in every calendar ([c39f61a](https://github.com/oldmoldycake/loreweave/commit/c39f61a6e1ad40830b6b00bb25ae7d64c5a0d427))
* **calendars:** let a date between two years go back where it came from ([76cefe6](https://github.com/oldmoldycake/loreweave/commit/76cefe66d7ee8b51673882af82884ef5858d7a7d))
* **calendars:** repair dates left in an inactive calendar ([876ecac](https://github.com/oldmoldycake/loreweave/commit/876ecacc145f7433ef462e091b2f88fa6663c61f))
* **calendars:** say what to do when the calendar was switched meanwhile ([cc68ccf](https://github.com/oldmoldycake/loreweave/commit/cc68ccf344ff002dfd2654bfee299527e26bf79d))
* **calendars:** say when an edit would only invert date ranges ([60ca3eb](https://github.com/oldmoldycake/loreweave/commit/60ca3ebc4e1435a0770ab83ab16411ef86941f22))
* **dates:** only check dates that are being changed ([e0dfa15](https://github.com/oldmoldycake/loreweave/commit/e0dfa15597cf3999abf43c05cea1b33bbb0b3450))
* delete map groups and entity types in turn with calendar changes ([78642a3](https://github.com/oldmoldycake/loreweave/commit/78642a36c44090340fe05b9113cdd68fa3a5515a))
* **deploy:** restart every service, and give up on hanging storage ([cb7970f](https://github.com/oldmoldycake/loreweave/commit/cb7970ff159745c14fa76d6d569ca05d146d744d))
* **entities:** keep a deleted entity off the screen ([bd79015](https://github.com/oldmoldycake/loreweave/commit/bd7901570358c9cff14226630cb9659a31411389))
* **entities:** keep the page when a refresh fails ([4a18a5b](https://github.com/oldmoldycake/loreweave/commit/4a18a5b43fea07ad2400aeccaeb0d4dff5243323))
* **entities:** lock an entity before deleting it ([387d5a4](https://github.com/oldmoldycake/loreweave/commit/387d5a4a13a661de98ea7e2b150e088ad2179411))
* **entities:** say that all shapes on maps go with an entity ([45901a1](https://github.com/oldmoldycake/loreweave/commit/45901a1822abe62b77866641eb6ab1663584a74d))
* **import:** stop at the first mistake in a list ([1c6f592](https://github.com/oldmoldycake/loreweave/commit/1c6f5924961df8d3fd9b65e61d0f71dabb582006))
* keep every date in place when calendars and their months change ([2e786bf](https://github.com/oldmoldycake/loreweave/commit/2e786bf8394bd62f6900417a73fc9f57dcfecd22))
* keep images, tags and maps as people left them, and find every name ([c8eca44](https://github.com/oldmoldycake/loreweave/commit/c8eca448ca09f0f1d5e75afa43766fecf53ef5b5))
* **maps:** keep shapes on other maps when a map is deleted ([d096175](https://github.com/oldmoldycake/loreweave/commit/d09617535946293f27a6efa6a274b199105a0c5f))
* **maps:** let Ctrl+click open the menu without moving anything ([071e222](https://github.com/oldmoldycake/loreweave/commit/071e22292df15b6385966bdb48b4ce13966820d6))
* **maps:** let go only of what a lost pointer holds ([1de369a](https://github.com/oldmoldycake/loreweave/commit/1de369a81ef68650e9c597d18a2ee15234c19148))
* **maps:** let map deletes in one world take turns ([e5f9fe0](https://github.com/oldmoldycake/loreweave/commit/e5f9fe07f6ef756feb4dc00ea93db5310e7e653e))
* **maps:** never move a pin by swipe or right-click ([78b7bcd](https://github.com/oldmoldycake/loreweave/commit/78b7bcd3bd6c4b898e7d4df9d07498c03719dabe))
* **maps:** start every press on the map from a clean state ([fbcc5d1](https://github.com/oldmoldycake/loreweave/commit/fbcc5d1def67dd33f816bcb8cb325cf827353822))
* **media:** check access again once an image has waited its turn ([6d0d223](https://github.com/oldmoldycake/loreweave/commit/6d0d223df7b27bad4f820e705e027b4c6701fd17))
* **media:** decode one large image at a time ([a2f131c](https://github.com/oldmoldycake/loreweave/commit/a2f131cdbe6afb2497d65cb3a55202f3fc3b2cb9))
* **media:** hold no database connection while an image waits its turn ([b3e0966](https://github.com/oldmoldycake/loreweave/commit/b3e0966c82b5b528ea894d0316600785f90118fd))
* **media:** hold no database connection while an upload is stored ([dc5e653](https://github.com/oldmoldycake/loreweave/commit/dc5e6530344fc076db0edec5255a9cb6e3c436b7))
* **media:** keep an upload's file exactly when its row may be there ([c98527a](https://github.com/oldmoldycake/loreweave/commit/c98527a60c3780e359f3f7d926e55f4c86503b5b))
* **media:** keep transparency and colours of uploaded images ([9a5dc39](https://github.com/oldmoldycake/loreweave/commit/9a5dc39313f7d0912f1dedf61ead2b358b416867))
* **media:** let browsers notice an image that storage cuts off ([4bb1df3](https://github.com/oldmoldycake/loreweave/commit/4bb1df38cafc329a70ebef8a95f8b7bb96b9ff25))
* **media:** show a replaced cover or map image at once ([0ba3a97](https://github.com/oldmoldycake/loreweave/commit/0ba3a9726cc2f27122ed27dbe3e78662f6d5042d))
* **media:** store an upload before changing the entity's pictures ([8bdf27c](https://github.com/oldmoldycake/loreweave/commit/8bdf27cd4d6a437b5842876472270ea6c2e6523f))
* **public:** give the page to the content, not the cover ([5215f9a](https://github.com/oldmoldycake/loreweave/commit/5215f9ada8892f0dc42a99e72a3761ce28ba0c1d))
* **public:** show the first entities below the cover ([ab429b2](https://github.com/oldmoldycake/loreweave/commit/ab429b2b62c59a61065ce29a42e10c45fba67d90))
* release the database connection before a response is sent ([2e9a3cd](https://github.com/oldmoldycake/loreweave/commit/2e9a3cdcd4a856b95275e56a6eded6a79530fc59))
* **search:** find entities by any part of their name ([4261cdc](https://github.com/oldmoldycake/loreweave/commit/4261cdc250a4fc5e5ebac92f32de3170ddd10931))
* **search:** keep letters typed while the address updates ([1c7f150](https://github.com/oldmoldycake/loreweave/commit/1c7f150a52329835de138c909610d502e8fc6c0f))
* **search:** read a lone minus as a dash, and one quote as unfinished ([c6f0cc2](https://github.com/oldmoldycake/loreweave/commit/c6f0cc251a9ff76505d464a29489e21a64633731))
* **storage:** give storage ten seconds to take in more of an upload ([409de68](https://github.com/oldmoldycake/loreweave/commit/409de6840d8ff1dcce841b050f69feca82ad1e55))
* **tags:** send added and removed tags, not the whole list ([e68824e](https://github.com/oldmoldycake/loreweave/commit/e68824e53dd01f62c767aa30a0f1da1448a3202a))
* **tags:** send changes of one entity in order ([efc7aff](https://github.com/oldmoldycake/loreweave/commit/efc7affdae5814f66b8685018b430c2e9cdc5766))
* take locks in one order when deleting ([1d802ff](https://github.com/oldmoldycake/loreweave/commit/1d802ffd43d7313d83395fdc90abea452f3197b0))
* **timeline:** read only what the timeline and backlinks show ([48e52c2](https://github.com/oldmoldycake/loreweave/commit/48e52c269dd2c65c1a9e49a5c30b32c0e1fa80ba))
* **writing:** restore old versions from a fresh copy ([817a2a7](https://github.com/oldmoldycake/loreweave/commit/817a2a7e2fd2f16df87d75549d1cb21dba22c02d))
* **writing:** tell people who may only read before they write ([c5aa39b](https://github.com/oldmoldycake/loreweave/commit/c5aa39b56ac391fa7f447706439b52b8ff6e5ea1))


### Performance Improvements

* **timeline:** let the database order and cut the timeline ([5d7bdbe](https://github.com/oldmoldycake/loreweave/commit/5d7bdbeb359f34d9228334dd7d57c6f3a1e24e98))
* **types:** count the entities of one world only ([0535226](https://github.com/oldmoldycake/loreweave/commit/0535226ff430e9d1ea91995512302bacb309e244))

## [2.2.0](https://github.com/oldmoldycake/loreweave/compare/v2.1.0...v2.2.0) (2026-12-30)


### Features

* **account:** change your display name and email address ([e38bf96](https://github.com/oldmoldycake/loreweave/commit/e38bf9612e2cbca262ce9b8cf03ba098336a3354))
* **account:** change your display name and email address ([fbc34ce](https://github.com/oldmoldycake/loreweave/commit/fbc34ce06914c296a00703b81528c8462df65e98))


### Bug Fixes

* **entities:** stop the entity list from pulling people back ([2c5e290](https://github.com/oldmoldycake/loreweave/commit/2c5e290774397413deb79f8117e375c24742f6e5))

## [2.1.0](https://github.com/oldmoldycake/loreweave/compare/v2.0.0...v2.1.0) (2026-12-30)


### Features

* admin page for accounts and sign-ups ([c20440f](https://github.com/oldmoldycake/loreweave/commit/c20440fc468fe7f82855b80dc869bc6ddfd8b3cf))
* **admin:** manage accounts and sign-ups on an admin page ([db01d09](https://github.com/oldmoldycake/loreweave/commit/db01d0940d8bc887047f76c079eddbc03b33a36a))
* **auth:** change or reset a password, and delete an account ([22bbe77](https://github.com/oldmoldycake/loreweave/commit/22bbe7754b0abe72b3d7635169d4d0f9a4c63c1d))
* create your own relationship types ([e51565e](https://github.com/oldmoldycake/loreweave/commit/e51565e431d6501ebff3b466e59935de9afa2151))
* create your own relationship types ([8cecb17](https://github.com/oldmoldycake/loreweave/commit/8cecb1791e8e17f4fcd5abfcd5ed56d71fcc7aa4))
* dates on map features, so borders can change over time ([c7e3343](https://github.com/oldmoldycake/loreweave/commit/c7e3343d08491809aaf39c828933002cfc70c25e))
* dates on map features, so borders can change over time ([b15ad18](https://github.com/oldmoldycake/loreweave/commit/b15ad182e9fd2b86f5bcdba61870b11b97fc9e0b))
* drag corners and text on maps, and fix what got in the way ([400ba5c](https://github.com/oldmoldycake/loreweave/commit/400ba5cbd544215da83b662d9ed596dac32a0b1a))
* export a world to one file, and import it as a new world ([98c5b33](https://github.com/oldmoldycake/loreweave/commit/98c5b33083ae24deedaef2bce6ea9a5d80901c71))
* export and import worlds, and a backup guide ([a70a74d](https://github.com/oldmoldycake/loreweave/commit/a70a74dc00ac5ed8657855780775fc72328c742b))
* faster pages, security headers and self-repairing images ([f414fe3](https://github.com/oldmoldycake/loreweave/commit/f414fe39bf202808150d6c8ae7acd943ebbf5f4f))
* hand a world over to another member ([f190291](https://github.com/oldmoldycake/loreweave/commit/f190291a6b2f0da0d8c1e66ddbf9ada67769c8f5))
* reshape regions and lines on a map by dragging their corners ([9c09cbd](https://github.com/oldmoldycake/loreweave/commit/9c09cbd4f79e86d8b339d5ffbca5dcdd86451a2e))
* **security:** tell browsers what the app's pages may do ([4643c9a](https://github.com/oldmoldycake/loreweave/commit/4643c9a204c20e17dd15dbe441f4d131692a1c18))
* version history for entities ([dff3ea0](https://github.com/oldmoldycake/loreweave/commit/dff3ea0f4d64b8aac548df92bde7835bacf0b093))
* version history for entities ([76a0526](https://github.com/oldmoldycake/loreweave/commit/76a0526d7943e6edcbaff055b825276defb7a358))
* world settings, password reset and account deletion ([1723eaa](https://github.com/oldmoldycake/loreweave/commit/1723eaa6b09e7f4542115cbc53438335119d2c56))
* **worlds:** hand a world over to another member ([5822848](https://github.com/oldmoldycake/loreweave/commit/5822848a76d0060fb712a7a74d6f23e1d67efbca))
* **worlds:** rename, describe and delete a world ([ee62057](https://github.com/oldmoldycake/loreweave/commit/ee62057f3de850343c36c1a5ffe23101fa9d8781))


### Bug Fixes

* allow larger text on large maps ([88cbdcb](https://github.com/oldmoldycake/loreweave/commit/88cbdcb77c42c910f451c9ebc2602472c6df66a0))
* **auth:** delete expired sessions ([ab86dc6](https://github.com/oldmoldycake/loreweave/commit/ab86dc66dc42f827e19519e0bda94c0dff5bd2e7))
* **deps:** bump the backend and frontend libraries, with the fixes they need ([2dff53b](https://github.com/oldmoldycake/loreweave/commit/2dff53bd43c50938b3373dde676e59ca98b83325))
* **deps:** bump the backend libraries ([ddf77ec](https://github.com/oldmoldycake/loreweave/commit/ddf77ec97fcbfaafe96de415173571d1d7f5a2c9))
* **deps:** bump the frontend libraries ([7ffc4c8](https://github.com/oldmoldycake/loreweave/commit/7ffc4c88d191dba99fea2f35227e33cf9a34b9cb))
* don't lose what was typed about something on a map ([b4ced98](https://github.com/oldmoldycake/loreweave/commit/b4ced98d0d61b1428d8c37fd633c19eda380fbb8))
* draw lines, corners and names on a map at the right size at any zoom ([9c09cbd](https://github.com/oldmoldycake/loreweave/commit/9c09cbd4f79e86d8b339d5ffbca5dcdd86451a2e))
* finish a line or region with a double-click, and place one pin, not two ([9c09cbd](https://github.com/oldmoldycake/loreweave/commit/9c09cbd4f79e86d8b339d5ffbca5dcdd86451a2e))
* ignore a pin or text placed next to the map ([9c09cbd](https://github.com/oldmoldycake/loreweave/commit/9c09cbd4f79e86d8b339d5ffbca5dcdd86451a2e))
* keep map groups that aren't on this map within reach ([fa869cc](https://github.com/oldmoldycake/loreweave/commit/fa869ccc1aba5b204122e9d9e4a83f15314e0e5d))
* keep the map editor's tools off the map ([9c09cbd](https://github.com/oldmoldycake/loreweave/commit/9c09cbd4f79e86d8b339d5ffbca5dcdd86451a2e))
* pin the images to exact versions ([aa3b71b](https://github.com/oldmoldycake/loreweave/commit/aa3b71bc14fea6e367135f67b290aba54281c912))
* pin the images to exact versions, with weekly update proposals ([99b78c1](https://github.com/oldmoldycake/loreweave/commit/99b78c1c2dfade70b6c6d3d1026010e1cc591fdc))
* say why a member or relationship type can't be removed, and which weights work ([1b906e6](https://github.com/oldmoldycake/loreweave/commit/1b906e6738a486664643364f3ef9ab50b725dbc8))
* show in a dropdown what its empty choice is called ([5757f75](https://github.com/oldmoldycake/loreweave/commit/5757f75aea2123b6e0a4cedd2eeb41e63447f3a7))
* show why something was refused in the dialog, not behind it ([2e8c2cb](https://github.com/oldmoldycake/loreweave/commit/2e8c2cb48f21b514352980883eb4ad61eb228ec5))
* show why something was refused in the dialog, not behind it ([0a47dbb](https://github.com/oldmoldycake/loreweave/commit/0a47dbba542d47df373c7b545380aafb72fd3dd6))
* word messages properly when the count is one ([870b733](https://github.com/oldmoldycake/loreweave/commit/870b73303ccd2258260629ab375cc3f371bd2864))
* word messages properly when the count is one ([7f5740f](https://github.com/oldmoldycake/loreweave/commit/7f5740fee26f457ddd382c459bed41c51a47d658))
* **worker:** recover images stuck in "processing" ([fa1336b](https://github.com/oldmoldycake/loreweave/commit/fa1336bddcd8d90fcb75a8646cfd031589526f18))
* **worlds:** creating worlds of the same name at the same moment ([20f413f](https://github.com/oldmoldycake/loreweave/commit/20f413f26d4ae4c2d4ea9be786f581f187915ad1))


### Performance Improvements

* **api:** compress pages, scripts and API responses ([23cfc89](https://github.com/oldmoldycake/loreweave/commit/23cfc89b3fd881efea4bd797ab67be846bcc7271))
* **frontend:** stop loading the whole icon library on every page ([ceaa315](https://github.com/oldmoldycake/loreweave/commit/ceaa315c9b4d0a78fd74f125b3b0d7da38b83671))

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
