# 对应源码说明 / Corresponding source

这是 **Trilium 笔记（Trilium Notes）HarmonyOS 应用 1.0.0** 的对应源码，按 **AGPL-3.0** 提供。

- 上游：TriliumNext **Trilium 0.107.0**（AGPL-3.0-or-later），源码树不随本仓库分发；构建脚本会按固定版本取回它（见 `README.md` 的构建说明）。
- 本仓库包含：ArkTS 宿主、页面覆盖层（`compatibility/overlay/standalone/`）、构建与发布脚本（`compatibility/build/`）、QA 用例（`qa/`）、商店材料（`docs/store/`）。
- 构建：先 `node compatibility/build/build-hap.mjs`（取上游源码、安装依赖、出调试 HAP），再 `node compatibility/build/build-app.mjs`（release `.app`）。本仓库的 `build-profile.json5` 里签名材料已被替换为占位符：用你自己的 DevEco 调试/发布签名配置，见 `docs/store/signing.md`。
- 隐私政策：`docs/store/privacy-policy.html`（由 `compatibility/overlay/standalone/60-about-privacy.js` 生成）。
- 许可证全文：`LICENSE`（AGPL-3.0）。

This is the corresponding source of the HarmonyOS build **Trilium Notes 1.0.0**, offered under **AGPL-3.0**. The upstream TriliumNext **Trilium 0.107.0** tree (AGPL-3.0-or-later) is fetched by the build scripts and is not vendored here. The signing material in `build-profile.json5` is replaced with placeholders; see `docs/store/signing.md` for how to sign your own build.
