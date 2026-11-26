/**
 * The privacy policy text - the ONE source (task T-06, ADR 0017).
 *
 * PRD v4 MH6 asks for a single Chinese text that produces both the full text inside the app and a
 * static HTML page AGC can point at. ADR 0017 chose the shape: this file holds the words, and
 * `compatibility/build/build-store-docs.mjs` renders `docs/store/privacy-policy.html` from it. Nothing
 * else in the repository holds a copy - a second copy is how the two places drift apart during the
 * minutes before a submission. `node compatibility/build/build-store-docs.mjs --check` re-renders and
 * compares by the ADR's rules, so editing the HTML by hand is a red build, not a shortcut.
 *
 * What may change here, and what may not: the WORDING is a copywriting job; the three MEANINGS are
 * fixed by the PRD and by the user, and changing one of them is a change of scope (a CRD):
 *
 *   1. the app collects no personal information (PRD MH6, R5);
 *   2. `ohos.permission.INTERNET` - the only permission the module declares
 *      (`entry/src/main/module.json5`) - is used for the app's own loopback page server and for the
 *      sync server the user types in, and for nothing else (PRD MH6);
 *   3. the app is a modified build of Trilium under AGPL-3.0, and how to obtain the corresponding
 *      source is written in `docs/store/source-offer.md` - not a URL invented here (PRD MH10).
 *
 * The shape is fixed too, because three different readers depend on it: `62-about.js` renders the
 * sections in order (T-07), the generator renders the same order into HTML, and both are compared
 * against the array below, item by item. `id` is the anchor slug the published page uses for a
 * section heading.
 *
 * This file is an ES module the build injects into the page's `<head>` before the application's entry
 * script (`inject.mjs`), and it is also imported by the generator and by unit cases under Node.
 * Nothing at the top level touches `window` or `document`, and the file has no side effects at all:
 * it is data.
 */

/** The policy's title, as the app, the published page and the AGC form all name it. */
export const PRIVACY_TITLE = 'Trilium 笔记 隐私政策';

/**
 * The policy, in reading order. Keep each paragraph one self-contained thought: the row that owns this
 * task asserts that the three meanings above are three different paragraphs by position, so merging
 * two of them is a red case, not a tidier document.
 */
export const PRIVACY_SECTIONS = [
    {
        id: 'scope',
        heading: '适用范围',
        paragraphs: [
            '本政策适用于「Trilium 笔记」这个鸿蒙应用（包名 com.leo50896.triliumnotes，以下称「本应用」）。',
            '本应用由使用者安装在自己的设备上使用。开发者不运营任何服务器，也不接收应用里的任何内容。',
        ],
    },
    {
        id: 'data',
        heading: '我们处理什么数据',
        paragraphs: [
            '本应用不收集个人信息：没有账号，没有统计与埋点，没有崩溃上报，也没有任何遥测，开发者手里没有你的任何数据。',
            '笔记保存在应用自己的本地存储里。只有你在设置里填写了同步服务器地址，笔记才会同步到那台服务器；地址由你提供，内容只在你与它之间传输。',
            '相机、相册与文件导入都由你主动发起，得到的照片或文件只被放进你正在编辑的那篇笔记，不离开设备，也不经过开发者。',
            '剪贴板是只写的：本应用只会把文字写进剪贴板，不读取剪贴板里的内容。',
            '导出与备份都由你自己发起：在设置里导出的备份文件落在应用自己的目录里，不会自动离开设备，开发者收不到也看不到它。',
        ],
    },
    {
        id: 'permission',
        heading: '权限',
        paragraphs: [
            '本应用在应用清单里只声明一个权限：网络访问。相机、相册、文件、位置、通讯录、剪贴板读取这些权限都没有声明。',
            '这个权限就是 ohos.permission.INTERNET，只用于两处：加载应用自带页面时访问的设备本机地址 127.0.0.1，以及你自己填写的同步服务器。开发者不参与这些连接，也不知道你填的是哪个地址。',
        ],
    },
    {
        id: 'licence',
        heading: '第三方与开源许可',
        paragraphs: [
            '本应用基于 Trilium 修改而来，按 AGPL-3.0 许可分发。对应源码可以从 https://github.com/Leo50896/trilium_Harmony 获取。',
            '修改的是随包分发的前端：手机端布局、同步地址的填写、从相机或相册导入图片这些部分，都在这份源码里；按这份许可的要求，对应源码与这个应用一并提供。',
            'Trilium 的著作权归它的作者所有。本应用是使用者的个人修改版，与上游项目没有隶属关系，也没有获得它的背书。',
        ],
    },
    {
        id: 'rights',
        heading: '你的权利',
        paragraphs: [
            '开发者手里没有你的任何数据，所以没有可供查询、更正或删除的个人信息记录，也没有需要注销的账号。',
            '留在设备上的笔记由你处置：可以在应用里删除单篇笔记；要一次清空全部数据，可以在系统设置里清除本应用的数据，或者直接卸载。卸载会删掉应用数据，删掉之后无法恢复。',
            '同步到你自建服务器上的那份数据由你管理，删除与备份都在那台服务器上完成。',
        ],
    },
    {
        id: 'changes',
        heading: '变更与联系',
        paragraphs: [
            '本政策随应用版本更新。正文有改动时，应用内这一页与随源码发布的静态页（docs/store/privacy-policy.html）会同时更新。',
            '本应用没有客服渠道，也不收集联系方式。与许可、源码有关的问题，请按 docs/store/source-offer.md 里的说明提出：对应源码怎么获取写在那份文件里；公开地址如果还没有定，那份文件会把它记为提交清单里的一项阻塞项。',
        ],
    },
];
