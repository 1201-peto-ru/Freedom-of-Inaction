-- 無為の自由 — 第2段階: 共有3D都市・施設・アバター
-- 設計書 05章「B — 都市・ポイント」のうち、第2段階で使うテーブル。

-- ---------------------------------------------------------------
-- avatar_items — アバターのパーツ（髪型・服装・色・小物）
-- price_points = 0 のものは全員が最初から使える。有料のものは
-- 第9段階（ショッピングモール・ポイント）で購入できるようにする。
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS avatar_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('hair','outfit','color','accessory')),
  price_points integer NOT NULL DEFAULT 0 CHECK (price_points >= 0),
  asset_key    text NOT NULL UNIQUE,
  color_hex    text,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

INSERT INTO avatar_items (id, name, kind, price_points, asset_key, color_hex, sort_order) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'ショート',       'hair',      0, 'hair_short',      NULL, 1),
  ('a0000000-0000-4000-8000-000000000002', 'ロング',         'hair',      0, 'hair_long',       NULL, 2),
  ('a0000000-0000-4000-8000-000000000003', 'ボブ',           'hair',      0, 'hair_bob',        NULL, 3),
  ('a0000000-0000-4000-8000-000000000004', 'お団子',         'hair',      0, 'hair_bun',        NULL, 4),
  ('a0000000-0000-4000-8000-000000000011', 'カジュアル',     'outfit',    0, 'outfit_casual',   NULL, 11),
  ('a0000000-0000-4000-8000-000000000012', 'パーカー',       'outfit',    0, 'outfit_hoodie',   NULL, 12),
  ('a0000000-0000-4000-8000-000000000013', 'スーツ',         'outfit',    0, 'outfit_suit',     NULL, 13),
  ('a0000000-0000-4000-8000-000000000014', 'ワンピース',     'outfit',    0, 'outfit_dress',    NULL, 14),
  ('a0000000-0000-4000-8000-000000000021', 'ネイビー',       'color',     0, 'color_navy',      '#2f3e66', 21),
  ('a0000000-0000-4000-8000-000000000022', 'ティール',       'color',     0, 'color_teal',      '#2a7f7a', 22),
  ('a0000000-0000-4000-8000-000000000023', 'コーラル',       'color',     0, 'color_coral',     '#c46a54', 23),
  ('a0000000-0000-4000-8000-000000000024', 'チャコール',     'color',     0, 'color_charcoal',  '#3a3d45', 24),
  ('a0000000-0000-4000-8000-000000000031', 'なし',           'accessory', 0, 'acc_none',        NULL, 31),
  ('a0000000-0000-4000-8000-000000000032', 'メガネ',         'accessory', 120, 'acc_glasses',   NULL, 32),
  ('a0000000-0000-4000-8000-000000000033', 'キャップ',       'accessory', 180, 'acc_cap',       NULL, 33),
  ('a0000000-0000-4000-8000-000000000034', 'ショルダーバッグ', 'accessory', 240, 'acc_bag',     NULL, 34)
ON CONFLICT (asset_key) DO NOTHING;

-- ---------------------------------------------------------------
-- user_inventory — 取得済みアイテム（装着は users.avatar に持つ）
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_inventory (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id     uuid NOT NULL REFERENCES avatar_items(id) ON DELETE CASCADE,
  equipped_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_id)
);

-- ---------------------------------------------------------------
-- shop_stores — ショッピングモールの店舗（モール内装で店舗ごとに別デザイン）
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shop_stores (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('official','partner')),
  description text NOT NULL DEFAULT '',
  link_url    text,
  asset_key   text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO shop_stores (id, slug, name, kind, description, link_url, asset_key, sort_order) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'avatar-boutique', 'アバター衣装店', 'official', '髪型・服装・色・小物を試せるショールーム。第9段階で購入に対応します。', NULL, 'store_boutique', 1),
  ('b0000000-0000-4000-8000-000000000002', 'tech-garage',     'ガジェット館',   'partner',  '開発道具と工作キットの専門店。', NULL, 'store_tech', 2),
  ('b0000000-0000-4000-8000-000000000003', 'design-studio',   'デザイン工房',   'official', '素材見本とデザインツールのショールーム。', NULL, 'store_design', 3),
  ('b0000000-0000-4000-8000-000000000004', 'cafe-minamo',     '喫茶ミナモ',     'partner',  '一息つくためのカフェ。', NULL, 'store_cafe', 4)
ON CONFLICT (slug) DO NOTHING;

-- ---------------------------------------------------------------
-- 季節イベントと世界状態（昼夜はサーバー時刻から算出し、保存しない）
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS season_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text NOT NULL,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  config     jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS world_state (
  id              integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  season          text NOT NULL DEFAULT 'standard',
  active_event_id uuid REFERENCES season_events(id) ON DELETE SET NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

INSERT INTO world_state (id, season) VALUES (1, 'standard')
ON CONFLICT (id) DO NOTHING;
