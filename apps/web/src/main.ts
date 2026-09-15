import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { createWebAdapter, setPlatform } from '@workbench/platform';

// 样式只引一个入口：L2 令牌 + reset + 背景层 + 全局覆盖都在里面。
// L1（tokens.less）与 mixins 由 vite.config.ts 的 additionalData 自动注入到每个组件样式块。
import '@workbench/ui/styles/index.less';

import App from './App.vue';
import { router } from './router';

// 注入平台适配器：必须在挂载之前，否则任何用到平台能力的组件都会抛错
setPlatform(createWebAdapter());

const app = createApp(App);

app.use(createPinia());
app.use(router);

app.mount('#app');
