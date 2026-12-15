import { defineConfig } from 'vite';

export default defineConfig({
  // 配信先は https://<ドメイン>/<ゲーム名>/ なので、アセットは相対パスで読み込む
  base: './',
});
