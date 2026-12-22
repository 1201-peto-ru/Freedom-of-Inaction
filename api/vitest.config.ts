import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // ブラウザでは importmap が解決する Three.js を、テストでは同梱のファイルへ向ける
      three: fileURLToPath(new URL('../web/vendor/three.module.js', import.meta.url)),
    },
  },
  test: {
    // テスト用 DB を共有するため、ファイルは1つずつ順番に実行する
    fileParallelism: false,
    testTimeout: 15000,
  },
});
