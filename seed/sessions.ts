// seed（pnpm db:seed）が手元の D1 に入れるセッションのトークン。e2e もここから Cookie の値を取る。
// どれも開発用の値で、リポジトリを読める人なら誰でも知っている。本番の D1 には入れない（seed/README.md）
// 形はログインが作るトークンと同じ base64url の43文字。DB には SHA-256 の16進を入れる

// 運用者のログインの ID。.dev.vars.example の OPERATOR_LOGIN_IDS と同じ値
export const SEED_OPERATOR_LOGIN_ID = 'github:9000000000000001';

export type SeedSession = { token: string; accountId: string; description: string };

export const SEED_SESSIONS = {
  admin: {
    token: 'dev-seed-admin-0000000000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000101',
    description: 'あおば開発の管理者（ミナト）。ひばり工房にも一般のユーザーとして入る',
  },
  member: {
    token: 'dev-seed-member-000000000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000102',
    description: 'あおば開発の一般のユーザー（ハルカ）',
  },
  otherOrg: {
    token: 'dev-seed-other-org-000000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000103',
    description: 'ひばり工房だけに入れる管理者（リン）',
  },
  operator: {
    token: 'dev-seed-operator-0000000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000104',
    description: 'どの組織にも属さない運用者',
  },
  billingAdmin: {
    token: 'dev-seed-billing-admin-00000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000117',
    description: '4つの担当組織の招待を承諾した請求管理者（アカネ）。業務用の所属は持たない',
  },
  invitee: {
    token: 'dev-seed-invitee-00000000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000108',
    description: 'どの組織にも属さず、ひばり工房のデザイン相談室への承諾待ちの招待だけが届いた人（ヒナタ）',
  },
  leftAll: {
    token: 'dev-seed-left-all-0000000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000110',
    description:
      'あおば開発に users の行だけを持ち、すべてのワークスペースから外れた人（ツバサ）。管理者でなく、招待も無い。入れる組織が無くてもログインできる',
  },
  unconsented: {
    token: 'dev-seed-unconsented-0000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000111',
    description: '今の版の規約に同意していない人（同意の行を持たない）。どの組織にも属さない',
  },
  journeyFirstVisit: {
    token: 'dev-seed-journey-first-00000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000121',
    description: '未同意でどの組織にも属さない人（サク）。同意と自分用の組織作成の流れ専用',
  },
  createOrg: {
    token: 'dev-seed-create-org-00000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000112',
    description: 'どの組織にも属さず、自分の組織を作る会員（ナギ）',
  },
  personalAdmin: {
    token: 'dev-seed-personal-admin00000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000115',
    description: '自分用の組織（personal）の本人（ユズキ）。依頼先の API と後続の画面の確認に使う',
  },
  trialAdmin: {
    token: 'dev-seed-trial-admin-0000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000113',
    description: 'かぜラボのお試しの管理者（イツキ）',
  },
  trialMember: {
    token: 'dev-seed-trial-member-000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000114',
    description: 'かぜラボのお試しのメンバー（フウカ）',
  },
  // 発行の知らせの e2e 専用。同じアカウントの別端末。既存 trialMember は読み取りのテストだけが使う。
  tokenNoticeIssuer: {
    token: 'dev-seed-token-issuer-000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000114',
    description: 'かぜラボのフウカの発行用端末（発行の知らせの e2e 専用）',
  },
  tokenNoticeViewer: {
    token: 'dev-seed-token-viewer-000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000114',
    description: 'かぜラボのフウカの確認用端末（発行の知らせの e2e 専用）',
  },
  // ログアウトのテストがそれぞれ消す専用セッション。e2e を並列に走らせても共有のセッションは残る
  adminLogout: {
    token: 'dev-seed-admin-logout-000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000101',
    description: 'admin と同じアカウントの2本目（e2e のログアウトが消す）',
  },
  journeyLogout: {
    token: 'dev-seed-journey-logout-0000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000101',
    description: 'admin と同じアカウントの、組織を切り替えてログアウトする流れ専用のセッション',
  },
  operatorLogout: {
    token: 'dev-seed-operator-logout-000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000104',
    description: 'operator と同じアカウントの2本目（e2e のログアウトが消す）',
  },
  // くもラボ（e2e の自分のテーマが使う組織）の3人と、プロフィール画像の離脱を確かめる1人。ほかの組織には入らない
  lookAdmin: {
    token: 'dev-seed-look-admin-00000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000105',
    description: 'くもラボの管理者で、テーマを選んでいない（カイ）',
  },
  lookMember: {
    token: 'dev-seed-look-member-0000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000106',
    description: 'くもラボの一般のユーザーで、テーマを選んでいない（ソウタ）',
  },
  lookThemed: {
    token: 'dev-seed-look-themed-0000000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000107',
    description: 'くもラボの一般のユーザーで、自分のテーマ（シンプル（ダーク））を選んでいる（コハル）',
  },
  avatarLeaver: {
    token: 'dev-seed-avatar-leaver-00000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000116',
    description:
      'くもラボの一般のユーザー（シオン）。e2e のプロフィール画像だけが、唯一のワークスペースを抜けて画像が消えることを確かめる',
  },
  journeyAdmin: {
    token: 'dev-seed-journey-admin-00000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000118',
    description: 'きり工房の管理者（エマ）。ワークスペースの流れ専用',
  },
  journeyLeader: {
    token: 'dev-seed-journey-leader-0000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000119',
    description: 'きり工房のリーダー（スイ）。ワークスペースの流れ専用',
  },
  journeyMember: {
    token: 'dev-seed-journey-member-0000000000000000000',
    accountId: '019a0000-0000-7000-8000-000000000120',
    description: 'きり工房の一般のユーザー（ユナ）。ワークスペースの流れ専用',
  },
} as const satisfies Record<string, SeedSession>;
