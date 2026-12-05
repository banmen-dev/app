// 部品の HTML を作る関数、画面の枠、テーマの切り替え。
// カタログ（index.html）と画面の見本が同じ関数を使い、見た目がずれないようにする。
// 本番の Svelte では、ここの関数がそれぞれ1つのコンポーネントになる。
// sample-data.js を先に読み込んでおくこと。
(function () {
  "use strict";
  const D = window.SQ_DATA;

  // ---- 見本の状態（使い込んだ状態か、最初の日か） ----
  // ?first=member は招待を承諾したばかりの一般、leader はワークスペースを任されたばかりのリーダー、
  // admin は運用者に組織を作ってもらったばかりで、まだワークスペースがない管理者
  const FIRST_ROLES = ["member", "leader", "admin"];
  // 最初の日のデータで描ける画面（空の状態を持つ画面と、空のデータでもそのまま描ける画面）。
  // 他の画面へのリンクは使い込んだ状態に戻し、URL で直に ?first を付けても無視する
  const WS_FIRST_PAGES = ["inbox.html", "backlog.html", "sprint.html", "plan.html", "connections.html", "members.html", "settings.html"];
  const FIRST_PAGES = {
    member: ["today.html", "notifications.html", ...WS_FIRST_PAGES],
    leader: ["today.html", "notifications.html", ...WS_FIRST_PAGES],
    admin: ["today.html", "notifications.html", "admin.html"],
  };
  const first = (() => {
    try {
      const v = new URLSearchParams(location.search).get("first");
      const here = location.pathname.split("/").pop() || "index.html";
      return FIRST_ROLES.includes(v) && FIRST_PAGES[v].includes(here) ? v : null;
    } catch (e) { return null; }
  })();
  const firstHref = (href, role = first) => (role && FIRST_PAGES[role].includes(href) ? `${href}?first=${role}` : href);
  // ワークスペースを作った直後の既定値は requirements.md の「機能」の冒頭。
  // 決まった欄の名前は作ったときに付けたまま、訳さない
  function freshData(role) {
    const me = { ...D.users[D.me], role: role === "member" ? "member" : "leader" };
    const common = {
      organizations: [{ ...D.organizations[0], admin: role === "admin" }], receivedInvites: [],
      tasks: [], inbox: [], archive: [], epics: {}, stories: {}, sprints: {}, comments: {}, history: {}, files: {},
      connections: [], notifications: [], completions: [], audit: [], capacity: [], invitations: [],
      categories: {}, repositories: {}, detailFields: ["受け入れ基準"], definitionOfDone: [], pointRates: [["2026-10", 4]], workspaceHolidays: [],
      storage: { ...D.storage, used: 0, byWorkspace: [] },
    };
    if (role === "admin") {
      return { ...common, users: { [D.me]: me }, workspaces: {}, members: [], seats: { ...D.seats, used: 1 },
        admin: { ...D.admin, users: [{ who: D.me, admin: true, wss: 0, lastLogin: "10/20" }], workspaces: [], holidays: [],
          allocTotals: [], loadTotals: [], audit: [["2026/10/20 09:00", null, "adminDesignated", me.name]], auditMore: false } };
    }
    const members = role === "leader"
      ? [{ who: D.me, role: "leader", joined: "2026-10-20", alloc: null }]
      : [{ who: "u2", role: "leader", joined: "2026-10-16", alloc: null }, { who: D.me, role: "member", joined: "2026-10-20", alloc: null }];
    // 人数は、この見本ではワークスペースの所属だけで数える
    return { ...common, users: { ...D.users, [D.me]: me }, workspaces: { wa: { ...D.workspaces.wa, role: role === "leader" ? "leader" : "member" } }, members,
      seats: { ...D.seats, used: members.length } };
  }
  if (first) Object.assign(D, freshData(first));
  try {
    const selected = new URLSearchParams(location.search).get("workspace") || sessionStorage.getItem("sq-design-workspace");
    if (selected && Object.hasOwn(D.workspaces, selected)) D.workspace = selected;
    if (Object.hasOwn(D.workspaces, D.workspace)) sessionStorage.setItem("sq-design-workspace", D.workspace);
  } catch (e) { /* URL を読めない場合は既定の見本 */ }

  // ---- 言葉の辞書（各キーはスクラムの言葉の文字列1つ） ----
  const DICT = {
    ganttDependencyConnect: "別のサブタスクのバーへ引いて、前後の関係を付ける",
    ganttDependencyRelation: "「{first}」を先に終え、「{waiting}」が待つ",
    ganttDependencyConflict: "待つサブタスクの開始日が、先に終えるサブタスクの終了日より前です。",
    ganttDependencyWarnLabel: "{relation}。{warning}",
    ganttDependencyHidden: "「{title}」と表示されていないサブタスクの関係を読む",
    ganttDragStart: "開始日を変える", ganttDragEnd: "期日を変える",
    ganttDragReversed: "両日を動かすには、先に端を引いて日付の順序を直してください。",
    ganttDatesSaving: "日付を保存しています",
    ganttDragFilledHint: "バーをドラッグで移動し、両端を引いて日付を変えられます。補った端や取り込み元の期日を動かすと自分の日付になります。",
    brandName: "Banmen",
    // 右下のフィードバックの入口（本番の FeedbackLauncher.svelte）
    feedbackOpen: "フィードバックを送る",
    feedbackTitle: "フィードバックを送る",
    feedbackField: "気づいたこと、困ったこと、不具合",
    feedbackHint: "{max}字まで。返事はしません。",
    feedbackPublic: "送った文は、公開の GitHub（banmen-dev/app）の Issue に載り、だれでも読めます。組織の名前、人の名前、秘密にしたいことは書かないでください。",
    feedbackPrivacy: "預かるものと消す時期",
    feedbackSend: "送る",
    feedbackSending: "送っています…",
    feedbackSent: "フィードバックを送りました。ありがとうございます。",
    feedbackEmpty: "送る文を入れてください。",
    feedbackRateLimited: "送る回数の上限に達しました。しばらく待ってから、もう一度送ってください。",
    feedbackStalled: "応答がありません。送り直せますが、前に送った文がすでに載っていて、同じ文が2件になることがあります。",
    feedbackImageField: "画像（なくても送れます）",
    feedbackImageDrop: "ここに画像をドラッグするか、貼り付けて付ける",
    feedbackImageDropOver: "離すと画像を付けます",
    feedbackImageHint: "PNG、JPEG、WebP の静止画を{count}枚まで、1枚 {size} MiB まで。画像は運用者だけが見ます。",
    feedbackImageChoose: "画像を選ぶ",
    feedbackImageFull: "画像は{count}枚まで付いています",
    feedbackImageFullHint: "別の画像を付けるには、付けた画像を外してください。",
    feedbackImageListLabel: "付けた画像",
    feedbackImageRemove: "外す",
    feedbackImageRemoveLabel: "{name} を外す",
    feedbackImageBusy: "送っている間は、画像を付けたり外したりできません。",
    feedbackImageRejected: "{name} は付けられませんでした。{reason}",
    feedbackImageTooMany: "付けられる画像は{count}枚までです。",
    feedbackImageTooLarge: "1枚 {size} MiB まで、一辺 {side} 画素までの画像だけ付けられます。",
    feedbackImageUnsupported: "PNG、JPEG、WebP の静止画だけ付けられます。",
    navSearchLabel: "画面とサブタスクを探す",
    navSearchPlaceholder: "画面やサブタスクを探す",
    taskTemplateDescription: "繰り返し使うストーリーとサブタスクの並びを用意します。",
    taskTemplateEmpty: "テンプレートがまだありません。",
    taskTemplateAskLeader: "ワークスペースのリーダーにテンプレートの作成を依頼してください。",
    taskTemplateManage: "テンプレートの設定を開く",
    taskTemplateChooseTask: "作るサブタスクを1件以上選んでください。",
    taskTemplateChooseDestination: "追加先を選んでください。",
    taskTemplateEnterTarget: "対象を入力してください。",
    taskTemplateEnterStart: "開始日を入力してください。",
    taskTemplateTitleLimit: "差し込み後の題を200字以内にしてください。",
    taskTemplateDueLimit: "期日が暦の範囲を超えています。",
    taskTemplateOmitted: "削除された決まった欄、区分、リポジトリの値は使わずに作ります。",
    taskTemplateChanged: "担当に選べるメンバーが変わりました。まだ作成されていません。最新の内容を確認してください。",
    taskTemplateItemLimit: "1つのテンプレートに登録できるサブタスクは50件までです。",
    organizationList: "ダッシュボード",
    avatarTitle: "プロフィール画像",
    avatarDescription: "この組織だけで使う画像。PNG、JPEG、WebP を選び、正方形に切り抜いて上げます。",
    avatarChoose: "画像を選ぶ", avatarRemove: "外す", avatarUpload: "上げる", avatarCancel: "やめる",
    avatarCropTitle: "プロフィール画像を切り抜く",
    avatarCropHint: "正方形の枠の中が上がります。画像をドラッグして位置を合わせます。移動ボタンにフォーカスすると矢印キーでも範囲を動かせます。",
    avatarCropArea: "切り抜きの範囲", avatarCropPosition: "中心の位置: 横 {x}%、縦 {y}%",
    avatarCropMove: "切り抜きの範囲を動かす",
    avatarCropLeft: "範囲を左へ", avatarCropRight: "範囲を右へ", avatarCropUp: "範囲を上へ", avatarCropDown: "範囲を下へ",
    avatarCropZoom: "拡大率", avatarCropZoomValue: "{value}倍",
    avatarTypeInvalid: "PNG、JPEG、WebP の画像を選んでください。SVG、GIF や画像でないファイルは使えません。",
    avatarSourceTooLarge: "元の画像は{max}MiB以下にしてください。",
    avatarDecodeFailed: "画像を読み込めませんでした。別の画像を選んでください。",
    avatarOutputTooLarge: "切り抜いた画像が{max}KiBを超えました。別の画像を選んでください。",
    avatarRejected: "画像を上げられませんでした。PNG、JPEG、WebP の静止画で、{bytes}KiB・縦横{pixels}px以下の画像が使えます。",
    avatarSaveFailed: "プロフィール画像を変更できませんでした。もう一度試してください。",
    avatarSaving: "画像を変更しています", avatarReading: "画像を読み込んでいます",
    avatarSaved: "プロフィール画像を上げました。", avatarRemoved: "プロフィール画像を外しました。",
    boardGroup: "グループ",
    boardGroupNone: "なし",
    boardGroupAssignee: "担当者",
    boardGroupNoParent: "親なし",
    boardGroupCount: "{count} 件",
    boardGroupDropBlocked: "ここには移動できません",
    taskParentTitle: '親の題: {title}',
    sprintStoryFilterLabel: '{story}で絞り込む: {title}',
    sprintStoryTotalsNote: '{sprint}の小窓の進み具合は全体、列の件数と{points}は絞り込み後の値です',
    sprintStoryCreateUnder: '絞り込んだ{story}の下に追加します',
    sprintNamingTitle: '{sprint}の命名ルール',
    sprintNamingDesc: '新しく作る{sprint}の名前の初期値。過去の名前は変わりません。',
    sprintNamingTemplate: '命名ルール',
    sprintNamingNumber: '次の番号',
    sprintNamingHint: '空なら名前を自動入力しません。',
    sprintNamingVariableN: '{n}: 次の番号',
    sprintNamingVariableYyyy: '{yyyy}: 開始日の年（4桁）',
    sprintNamingVariableYy: '{yy}: 開始日の年（下2桁）',
    sprintNamingVariableMm: '{mm}: 開始日の月（2桁）',
    sprintNamingVariableM: '{m}: 開始日の月',
    sprintNamingVariableDd: '{dd}: 開始日の日（2桁）',
    sprintNamingVariableD: '{d}: 開始日の日',
    sprintNamingVariableW: '{w}: 月の中の週（1〜7日が1、8〜14日が2）',
    sprintNamingVariables:
      '{n}: 次の番号、{yyyy}/{yy}: 年（4桁/2桁）、{mm}/{m}: 月（2桁/そのまま）、{dd}/{d}: 日（2桁/そのまま）、{w}: 月の中の週（1〜7日が1、8〜14日が2）。日付は開始日から取ります。',
    sprintNamingExample: '次の名前の例（{date}）: {name}',
    sprintNamingEmpty: '名前なし',
    sprintNamingUnknown: '使えない変数があります。使える変数の一覧を確認してください。',
    sprintNamingNumberInvalid: '次の番号は1以上の整数で入れてください。',
    sprintNamingTooLong: '命名ルールは{max}字以内で入れてください。',
    sprintNamingInvalidCharacter: '命名ルールに使えない文字が含まれています。',
    sprintNamingExpansionFailed:
      '名前の初期値が{max}字を超えます。名前を入力するか、開始日や命名ルールを変えてください。',
    sprintNamingExpansionWarning: '次の開始日の名前が{max}字を超えるため、自動入力できません。このルールは保存できます。必要ならルールを短くしてください。',
    sprintNamingNumberRefreshed: '次の番号を最新の値（{number}）に更新しました。',
    sprintNamingUnchanged: '保存した内容から変わっていません。',
    sprintNamingUnavailable: '保存できませんでした。操作できない状態のため、画面を読み直します。',
    sprintNamingLoadFailed: '命名ルールを読み込めませんでした。もう一度試してください。',
    sprintNamingSave: '保存する',
    sprintNamingSaving: '保存しています',
    sprintNamingSaved: '{sprint}の命名ルールを保存しました。',
    sprintNamingFailed: '命名ルールを保存できませんでした。入力を残してあります。もう一度試してください。',

    billingTitle: '請求管理者',
    billingRemoveFor: '{name}の請求管理者を解除する',
    billingAcceptFor: '{name}の請求管理者の指名を承諾する',
    billingDeclineFor: '{name}の請求管理者の指名を辞退する',
    billingInvitationEmpty: '届いた請求の指名はありません。',
    billingNominationHint: '指名元の権限が解除された指名や、最初の担当者が承諾した後に残った初回指名は、同じアカウントIDで指名し直してください。',
    billingHistoryEmpty: '担当者の変更履歴はまだありません。',
    billingRateLimited: '操作が続いたため、しばらく待ってからもう一度試してください。',

    billingLead: '業務利用とは別に、請求の担当者を管理します。ベータ中の契約変更・支払いは運用者に連絡してください。',
    billingAccountId: 'あなたのアカウントID',
    billingAccountHint: '指名する人にこのIDを伝えてください。指名は本人が承諾するまで有効になりません。',
    billingInvitations: '届いた請求の指名',
    billingOrganizations: '担当する組織',
    billingEmpty: '担当する組織はまだありません。',
    billingAccept: '承諾する',
    billingDecline: '辞退する',
    billingInvite: '指名する',
    billingTargetAccount: '指名する人のアカウントID',
    billingAdministrators: '{name}の請求管理者',
    billingRemove: '解除する',
    billingRemoveTitle: '請求管理者の指名を解除しますか',
    billingRemoveText: '{name}の請求管理権限または承諾待ちの指名を解除します。利用権限や契約は残ります。',
    billingLastHint: '契約中は最後の承諾済み担当者を解除できません。新しい担当者の承諾を待ってから解除してください。',
    billingPending: '承諾待ち',
    billingActive: '承諾済み',
    billingFailed:
      '操作できませんでした。権限や指名の状態、アカウントIDを確認してください。契約中の最後の担当者は解除できません。',
    billingRefreshFailed: '変更は保存しましたが、一覧を更新できませんでした。画面を読み直してください。',
    billingSaved: '変更を保存しました。',
    billingBusy: '保存しています',
    billingHistory: '担当者の変更履歴（最新50件）',
    billingEventInvited: '指名',
    billingEventAccepted: '承諾',
    billingEventDeclined: '辞退',
    billingEventRemoved: '解除',
    billingBootstrap: '最初の請求管理者を指名',
    billingBootstrapHint:
      '運用者だけの操作です。承諾済みの請求管理者がいない組織に、利用する組織管理者とは別に指名します。',
    billingSlug: '組織のslug',
    billingBack: '担当する組織の一覧へ',
    billingTarget: '対象アカウント',
    billingActor: '操作したアカウント',
    billingOpen: '請求管理者を管理する',
    // 担当組織の契約と使用量（#1241）。契約の語は組織の管理のプランの節（orgPlan*、planTerms、operatorPlanNone）と同じ
    billingSummary: '{name}の契約と使用量',
    // 契約と使用量だけが読めなかったとき。担当者の管理は続けて使える
    billingSummaryLoadFailed: '契約と使用量を読み込めませんでした。担当者の管理はこのまま使えます。',
    billingSummaryRetrying: '契約と使用量を読み直しています',
    billingSummaryRetryFailed: 'もう一度読み込めませんでした。時間をおいて試してください。',
    billingStateLabel: '利用の状態',
    billingStateActive: '利用中',
    billingStateSuspended: '一時停止中',
    billingStateCancelled: '解約で停止',
    // 解約で停止した組織のデータを消す予定日（{date}）。予定日を過ぎても消すまでは一覧に残る
    billingPurgeOn: '{date} にデータを消します',
    billingPurgeDue: 'データを消す予定日（{date}）を過ぎています',
    // お試しの期限。契約の更新日ではなく、契約を結ぶまでの期限。値は組織の管理の画面と同じ orgTrialEndsOn
    billingTrialLabel: 'お試しの期限',
    billingUsageSeatsLabel: '人数',
    // 使用量と上限を並べる。{used} は数える人の数（招待中の人を含む）、{limit} は人数の上限
    billingUsageSeats: '{used} / {limit}\u00a0人',
    billingUsageStorageLabel: '容量',
    // {used} と {quota} は容量の表示（operatorQuotaSize など）
    billingUsageStorage: '{used} / {quota}',
    billingUsageNote:
      '使用量は{organization}全体の合計です。人数は招待中の人を含み、容量は添付ファイルと Wiki（過去の版を含む）の合計です。',
    // 解約かお試しの期限切れで止まった組織を、請求管理者がプランを買い直して自動で再開する（#1907）
    billingRepurchaseAction: 'プランを買い直す',
    billingRepurchaseNote: '支払いが済むと、{organization}は使えるようになります。',
    // Stripe のカスタマーポータル（#1903）
    billingPortalAction: '支払いを管理する',
    billingPortalNote: '支払い方法、請求書と領収書、解約は Stripe の画面で行います。',
    billingPortalEmailNote: '請求のメールの送り先も Stripe の画面で変えます。担当を引き継いだら、自分のメールアドレスに変えてください。',
    billingPortalPlanNote: 'プランの変更も Stripe の画面で行います。',
    billingPortalFailed: '支払いの管理の画面を開けませんでした。もう一度試してください。',
    // 契約の表示（請求画面の見本が使う。組織の管理の画面の見本は文を直に書いている）
    orgTrialEndsOn: '{datetime} ごろに止まります',
    orgPlanTermsLabel: '契約',
    orgPlanExtraLabel: '追加容量',
    orgPlanExtraNone: 'なし',
    orgPlanNoneNote: 'まだ契約していません。上限は運用者が決めた値です。',
    orgPlanContact: 'プラン、支払いの周期、追加容量を変えるときは、運用者に問い合わせてください。',
    orgPlanContactExtra: '追加容量を足すときと、51 人以上の個別の契約にするときは、運用者に問い合わせてください。',
    orgPlanContactCustom: '個別の契約です。プラン、支払いの周期、追加容量を変えるときは、運用者に問い合わせてください。',
    orgPlanBetaFree: 'ベータの間は、どのプランも無料です。',
    orgPlanChangeAction: 'プランを変える',
    // 請求のフラグがオンのとき（Stripe Checkout）。確定すると Stripe の支払いの画面へ移り、支払いが済んだ後に契約へ反映する
    orgPlanCheckoutNote: 'お支払いは Stripe の画面で行います。支払いが済むと、プランが変わります。',
    orgPlanCheckoutHistoryNote: '支払いが済んだ後のプランの変更は、{organization}の変更の履歴に「Stripe」の操作として残ります。',
    orgPlanCheckoutSubmit: 'お支払いへ進む',
    orgPlanCheckoutMoving: '支払いの画面へ移っています',
    orgPlanCheckoutFailed: '支払いの画面を開けませんでした。もう一度試してください。',
    orgPlanCheckoutRateLimited: '短い間に試しすぎました。少し待ってからもう一度試してください。',
    orgPlanCheckoutTrialNote: '支払いが済むと、お試しは終わり、期限で止まらなくなります。',
    orgPlanCheckoutRequired: '今はプランを変えられません。時間をおいてもう一度試してください。',
    orgPlanCheckoutSuccess: '支払いを受け付けました。反映まで少し時間がかかることがあります',
    orgPlanCheckoutCancel: '支払いを取りやめました',
    orgPlanCheckoutExists: 'プランの変更は支払いの管理の画面で行います',
    orgPlanAskBillingAdmin: 'プランの変更は請求管理者に頼んでください。',
    orgHistoryActorStripe: 'Stripe',
    planTerms: '{plan}・{interval}',
    operatorPlanNone: '未契約',
    trialExpired: 'お試しの期限を過ぎています',
    planCustomLimits: '{terms}（{members} 人・標準 {quota} GB）',
    orgPlanPersonalNote: '自分用の{organization}は、人数が本人1人のパーソナルに決まっています。',
    orgPlanContactPersonal: '容量を足すときは、運用者に問い合わせてください。',
    orgPlanExtraUnits: '+{size} GB × {units} 口',

  delegateeEmptyText: 'サブタスクの引き出しで新しい名前を入力すると、名簿に追加できます。',
  delegateeAssignFailed: '依頼先を変更できませんでした。サブタスクの状態や名簿を確認し、もう一度選んでください。',
  delegateeAssignUnavailable: '依頼先またはサブタスクの状態が変わった可能性があります。名簿とサブタスクを確認して、もう一度試してください。',
  delegateeDeleteFailed: '依頼先を削除できませんでした。一覧を確認して、もう一度試してください。',
  delegateeReloadFailed: '依頼先は保存済みですが、サブタスクを読み直せませんでした。引き出しを開き直してください。',
  delegateeLoading: '名簿を読み込んでいます',
  delegateeReadonly: '完了済み、バックログ以外、または書き込みできないサブタスクの依頼先は変更できません。',

  delegateeNone: '依頼先なし',
  delegateeNew: '新しい依頼先の名前',
  delegateeAdd: '「{name}」を足す',
  delegateeSave: '名前を保存する',
  delegateeRemove: '削除する',
  delegateeCancel: 'やめる',
  delegateeDeleteTitle: '依頼先を削除しますか',
  delegateeDeleteText: '「{name}」を名簿から削除し、未完了のサブタスクから外します。元には戻せません。完了したサブタスクには名前が残ります。',
  delegateeFailed: '依頼先を更新できませんでした。名前の重複や名簿の上限を確認し、もう一度試してください。',
  delegateeLoadFailed: '依頼先を読み込めませんでした',
  delegateeRefreshFailed: '依頼先の一覧を更新できませんでした',
  delegateeEmpty: '依頼先はまだありません',
  delegateeDesc: 'サブタスクの引き出しで足した依頼先の名前を直したり、削除できます。',
  delegateeBusy: '保存しています',
  delegateeInvalid: '名前は1〜50文字で入力してください。改行や制御文字は使えません。',

    mobilePageToolsLabel: "画面上部の操作",
    menu: "メニュー",
    close: "閉じる",
    taskTitleRequired: "タイトルを入れてください",
    fieldTitle: "タイトル",
    taskTitlePlaceholder: "何をするか",
    fieldBody: "本文",
    taskParent: "親の{story}",
    storyCreateSubmit: "作る",
    discardTitle: "書きかけを捨てますか",
    discardText: "保存していない変更があります。捨てると元に戻せません。",
    discardKeep: "書き続ける",
    discardConfirm: "捨てる",
    loading: "読み込んでいます",
    taskSaveConflict: "この{task}は{done}になっているため、{points}は直せません。",
    taskAssigneeDone: "この{task}は{done}になっているため、{assignee}は替えられません。",
    assigneeCandidatesFailed: "{assignee}の候補を読み込めませんでした",
    attrSearchLabel: "{attr}を探す",
    attrSearchEmpty: "当たる候補はありません",
    assignToMe: "自分に割り当てる",
    assigneeMe: "{name}（自分）",
    cardTitleEditLabel: "タイトルを直す: {title}",
    cardTitleDone: "この{task}は{done}になっているため、タイトルは直せません。",
    cardTitleImported: "取り込んだ{task}のタイトルは直せません。",
    cardColumnChange: "{column}を変更",
    cardColumnChangeTitle: "「{title}」の{column}を変更",
    cardColumnChangeField: "移す先の{column}",
    cardColumnChangeHint: "選んだ{column}の末尾に置きます。{done}の{column}を選ぶと、この{task}を{done}にします。",
    cardColumnChangeSubmit: "移す",
    cardColumnDone: "この{task}は{done}になっているため、{column}は変えられません。",
    cardParentChange: "親を変更",
    cardParentDone: "この{task}は{done}になっているため、親は変えられません。",
    cardReopenFirst: "先に{done}を戻してください。",
    cardLinkCopy: "リンクをコピー",
    cardLinkCopied: "「{title}」のリンクをコピーしました",
    storyCreating: "作っています",
    dueClear: "クリア",
    treeAddKind: "足す種類",
    ganttAddAbove: "上に追加",
    ganttAddBelow: "下に追加",
    ganttAddAboveRow: "{title}の上に追加",
    ganttInsert: "行の間に課題を追加",
    ganttRootCreate: "末尾に課題を追加",
    ganttRootCreateButton: "末尾に課題を作成",
    ganttInsertPlaceholder: "題を入力",
    ganttCreate: "作成",
    storyTitleExample: "〇〇として、△△のために、□□したい",
    storyTitleHint: "「{example}」の形で、ユーザーの視点から書けます。",
    storyTitleDraftHint: "「{example}」の形で、ユーザーの視点から書けます。Enter で作成します。",
    storyAcceptance: "受け入れ条件",
    createSheet: "起票",
    createSheetOpenFailed: "起票を開けませんでした。画面を読み直して、もう一度試してください。",
    markdownToolbar: "本文の書式", slashBullet: "箇条書き", slashTodo: "チェックリスト", slashCode: "コード", slashQuote: "引用",
    createSheetReloadFailed: "作成済みですが、一覧を読み直せませんでした。画面を開き直してください。",
    createKind: "作る種類",
    createSheetCreated: "{kind}「{title}」を作りました",
    createSheetOpen: "作ったものを開く",
    createChoicesFailed: "属性を読み込めませんでした。もう一度試してください。",
    createSheetUnavailable: "作る先が終了しているか、書き込む権限がありません。書いた内容は写して残せます。",
    createSheetConflict: "親が完了した可能性があります。親を選び直してください。",
    createSheetGone: "親や担当が見つかりません。属性を読み直して選び直してください。",
    createSheetFailed: "作れませんでした。入力を残しています。もう一度試してください。",
    mobileTabs: "よく使う画面",
    mobileMenu: "すべてのメニュー",
    favorites: "お気に入り",
    favoriteAdd: "お気に入りにする",
    favoriteRemove: "お気に入りから外す",
    favoriteLoadFailed: "お気に入りを読み込めませんでした。",
    favoriteLimit: "お気に入りは20件までです。登録した対象の星を外してから追加してください。",
    favoritesEmpty: "お気に入りはまだありません",
    favoritesEmptyText: "{task}、{story}、{epic}、Wiki のページの星を押すと、ここに並びます。",
    favoriteKindWikiPage: "Wiki のページ",
  signupTitle: "会員登録",
  onboardingStart: "利用開始の設定",
  onboardingProfileInvalid: "表示する名前は1〜100文字、肩書きは100文字以内で入力してください。改行や制御文字は使えません。",
  onboardingProfileFailed: "プロフィールを保存できませんでした。入力を残したまま、もう一度試せます。",
  onboardingSaving: "保存しています",
  onboardingProfileSaved: "作成済みの個人用URLです。あとから変更できません。プロフィールは保存済みです。",
  onboardingPersonalUrlSaved: "作成済みの個人用URLです。あとから変更できません。",
  onboardingBlockedTitle: "利用開始を再開できません",
  onboardingPersonalUrlLiveHint: "自分だけで使う場所のURLです。半角の英小文字・数字・ハイフンで2〜40文字。あとから変更できません。",
  onboardingTeamUnavailable: "このチームの利用開始を再開できません。ダッシュボードに戻り、権限とワークスペースを確認してください。",
  onboardingWorkspaceFailed: "チームは作成済みですが、招待先のワークスペースを作れませんでした。もう一度試してください。",
  onboardingEmailsInvalid: "Googleでログインするメールアドレスを、カンマか改行で区切って1〜20件入力してください。",
  onboardingInvitationsFailed: "一部の招待を作成できませんでした。作成済みのリンクは残しています。入力を確認してもう一度試してください。",
  onboardingCopyFailed: "コピーできませんでした。表示されたURLを選択してコピーしてください。",
  onboardingPersonalUnavailable: "作成済みの自分用の組織に入れません。ダッシュボードで状態を確認してください。",
  onboardingReturnOrganizations: "ダッシュボードに戻る",
  onboardingInviteChoiceLiveNote: "個人用はこのまま使い始められます。チームで使う場合は、組織と招待先のワークスペースを作ります。チーム利用はあとからでも始められます。",
  onboardingStartPersonal: "個人用で使い始める",
  onboardingTeamCreateNote: "チームの{organization}を作成します。ベータの間は無料で、期限はありません。招待先のワークスペースも用意します。",
  onboardingCreateTeam: "組織を作って進む",
  onboardingInviteLiveLead: "Googleアカウントで参加するメンバーの招待リンクを作りましょう。",
  onboardingGoogleEmails: "招待するGoogleアカウントのメールアドレス",
  onboardingInviteLiveNote: "カンマか改行で区切って20件まで。メールは送信しません。作成したURLを本人に共有してください。再発行すると同じ宛先の古いURLは使えなくなります。",
  onboardingCreateInvites: "招待リンクを作成",
  onboardingCopyLink: "招待リンクをコピー",
  onboardingInviteSecrets: "このページを離れると、作成した招待URLは再表示できません。本人に共有するまで、このページを開いたままにしてください。",
  onboardingInvitationFailed: "招待を作成できませんでした。",
  onboardingCopied: "{email} の招待リンクをコピーしました。",
  onboardingStartTeam: "チームで使い始める",
  onboardingInviteChoice: 'チームメイトを招待',
  onboardingPersonalUrl: "個人用のURL",
  onboardingPersonalUrlHint: "自分用の場所のURLです。チーム利用の有無にかかわらず使います。この見本では作成されません。",
  onboardingTeamUrl: "チーム用のURL",
  onboardingInviteChoiceLead: "個人用の準備ができました。チームメイトも招待しますか？",
  onboardingInviteChoiceNote: "チームで使う場合は、チームの組織を作ってメンバーを招待します。チーム利用はあとからでも始められます。",
  onboardingNoTeam: "今は招待せずに見本を終える",
  onboardingAddTeam: "チームを作って招待する",
  onboardingPreview: "利用開始のプレビュー",
  onboardingOpen: "利用開始の流れを見る（プレビュー）",
  onboardingDisclosure: "操作できるデザインの見本です。入力は保存されず、登録・送信・外部接続は行われません。",
  onboardingExit: "プレビューを閉じる",
  onboardingStep: "{total} ステップ中 {current}",
  onboardingAccount: "Banmen をはじめる",
  onboardingAccountLead: "チームの仕事を、一歩ずつ前へ。まずはアカウントを選びましょう。",
  onboardingOrganization: "{organization}を作成",
  onboardingOrganizationLead: "チームが集まる場所に、名前を付けましょう。",
  onboardingProfile: "プロフィールを設定",
  onboardingProfileLead: "表示する名前を決めましょう。",
  onboardingInvite: "チームメイトを招待",
  onboardingInviteLead: "一緒に仕事を進める仲間を迎えましょう。",
  onboardingGoogle: "Google で続ける（見本）",
  onboardingGithubAccount: "GitHub で続ける（見本）",
  onboardingAuthNote: "このボタンは次の見本に進みます。外部サービスでのログインは始まりません。",
  onboardingOrganizationName: "{organization}の名前",
  onboardingOrganizationExample: "ひばり工房",
  onboardingUrlHint: "URL の表示例です。このアドレスは作成されません。",
  onboardingOrganizationNote: "本登録では、{organization}を作るとすぐに使い始められます（ベータの間は無料で、期限はありません）。この見本では作成も課金も行いません。",
  onboardingCreatePreview: "作成後の画面を見る",
  onboardingName: "表示する名前",
  onboardingNameExample: "ユイ",
  onboardingJob: "役割・肩書き（任意）",
  onboardingJobExample: "ソフトウェアエンジニア",
  onboardingProfileNote: "名前と肩書きの入力例です。画像の変更とプロフィールの保存は行いません。",
  onboardingContinue: "次へ",
  onboardingSkip: "スキップ",
  onboardingInviteLabel: "メールアドレス",
  onboardingInviteNote: "複数の宛先をカンマで区切る入力例です。招待メールは送信されません。",
  onboardingLinkPreview: "招待リンクの案内を見る",
  onboardingLinkNote: "見本のため招待リンクは発行・コピーされません。実際の招待は正式な登録後に行います。",
  onboardingSkipFinish: 'スキップして会員登録へ',
  onboardingFinish: "見本を終えて会員登録へ",
  onboardingBack: "戻る",
  onboardingProgress: "利用開始のステップ",
    wiki: "Wiki",
    orgWiki: "{organization}の Wiki",
    orgWikiAccess: "この組織の全員が、読んで書けます。",
    orgWikiTreeLabel: "組織の Wiki のページ",
    wikiPage: "ページ",
    wikiRevision: "版",
    wikiChildPage: "子のページ",
    wikiAdd: "ページを足す",
    wikiAddChild: "子のページを足す",
    wikiUpload: ".md を上げる",
    wikiUploadUnread: "本文を読み取れないため、題と字数は表示できません。",
    wikiUploadTitleInvalid: "題を決められません。ファイル名を1〜100字にするか、frontmatterのtitleを直して選び直してください。",
    wikiUploadUncertain: "保存されたか確認できません。同じページを重ねて作らないよう、一覧を読み直して確認してください。",
    wikiUploadRefresh: "ページの一覧を読み直す",
    wikiUploadNewPages: "送信後に増えたページは{count}件です。",
    wikiUploadAcknowledge: "一覧を確認しました。重複する可能性を了承して再送します。",
    wikiUploadRefreshFailed: "ページの一覧を読めませんでした。もう一度読み直してください。",
    wikiDownloadMetadataLimit: "書き出したfrontmatterは読み取りの上限を超えます。上げ直す前にfrontmatterを短くしてください。",
    wikiUploadParent: "足す場所（親のページ）",
    wikiUploadParentHint: "選んだ親の下へ新しいページを足します。既存のページは上書きしません。",
    wikiUploadDrop: "ここに .md をドラッグ",
    wikiUploadHint: "UTF-8の .md を一度に20ファイルまで。フォルダとzipは受け付けません。",
    wikiUploadChoose: "ファイルを選ぶ",
    wikiUploadTitle: "題: {title}",
    wikiUploadFromTitle: "（frontmatter の title）",
    wikiUploadFromName: "（ファイル名）",
    wikiUploadLength: "{count}字",
    wikiUploadRemove: "外す",
    wikiUploadRemoveLabel: "{name}を外す",
    wikiUploadReading: "ファイルを読んでいます",
    wikiUploadCount: "{count} / 20 ファイル",
    wikiUploadFix: "足せないファイルを外すと、残りをまとめて足せます。",
    wikiUploadCountError: "20ファイルまで選んでください。選択済みのファイルは残してあります。",
    wikiUploadSubmit: "{count} 件をページとして足す",
    wikiUploadSaving: "ページを足しています",
    wikiUploadDone: "{count}件のページを足しました。",
    wikiUploadExtension: ".md ではないため、足せません。",
    wikiUploadFileName: "ファイル名は使えない文字を含めず、255字までにしてください。",
    wikiUploadTooLong: "本文はfrontmatterを含めて10万字までです。",
    wikiUploadUtf8: "UTF-8のファイルを選んでください。",
    wikiUploadRead: "ファイルを読めませんでした。外して選び直してください。",
    wikiUploadQuota: "組織の容量の上限に達したため、ページを足せません。管理者に相談してください。",
    wikiUploadRate: "取り込む件数の上限に達しました。しばらく待ってから、もう一度試してください。",
    wikiUploadGone: "足す先が見つからないか、利用できなくなりました。親を選び直すか、Wikiを読み直してください。",
    wikiUploadInvalid: "取り込めないファイルがあります。ファイルの内容を確かめ、外して選び直してください。",
    wikiUploadFailed: "ページを足せませんでした。選んだファイルは残してあります。",
    wikiDownload: ".md で落とす",
    wikiDownloadAddedTitle: "題をfrontmatterに補って書き出しました。",
    wikiDownloadRaw: "frontmatterを読めないため、題を足さず本文のまま書き出しました。",
    wikiDownloadTooLong: "書き出した本文は10万字を超えます。上げ直す前に本文を短くしてください。",
    wikiEdit: "編集する",
    wikiSave: "保存する",
    wikiSaving: "保存しています",
    wikiDelete: "消す",
    wikiDeleteTitle: "ページを消す",
    wikiDeleteText: "「{title}」を消します。消したページは画面から消え、この版では戻せません。",
    wikiDeleteChildren: "子のページ{count}件は「{parent}」の末尾へ上がります。",
    wikiDeleting: "ページを消しています",
    wikiDeleted: "「{title}」を消しました。",
    wikiDeleteForbidden: "このページを消す権限がありません。Wikiを読み直してください。",
    wikiDeleteGone: "ページが見つかりません。すでに消された可能性があります。Wikiを読み直してください。",
    wikiDeleteConflict: "ページの状態が変わったため消せませんでした。Wikiを読み直してください。",
    wikiDeleteFailed: "ページを消せませんでした。Wikiを読み直して、もう一度試してください。",
    wikiReload: "Wikiを読み直す",
    wikiReloading: "Wikiを読み直しています",
    wikiReloadFailed: "Wikiを読み直せませんでした。「Wikiを読み直す」で、もう一度試してください。",
    wikiDeleteRefreshFailed: "ページは消しましたが、画面を読み直せませんでした。Wikiを読み直してください。",

    wikiAccess: "このワークスペースのメンバー全員が、読んで書けます。",
    wikiPageList: "ページの一覧",
    wikiClosed: "終了したワークスペースの Wiki は読むだけです。",
    wikiTreeLabel: "ワークスペースの Wiki のページ",
    wikiTreeEmpty: "まだありません",
    wikiExpand: "{title}を開く",
    wikiCollapse: "{title}を閉じる",
    wikiCrumbs: "ページの道筋",
    wikiTop: "最上段のページ",
    wikiEmpty: "ページはまだありません",
    wikiEmptyText: "ページを足して、チームの手順や決まりを残せます。",
    wikiNotFound: "ページが見つかりません",
    wikiTitle: "題",
    wikiBody: "本文",
    wikiBodyHint: "Markdown で書けます。本文は10万字までです。",
    wikiTitleFromBody: "題は本文の title から取っています。変えるときは本文を直します。",
    wikiTitleInvalid: "題は使えない文字を含めず、1〜100字で入れてください。",
    wikiBodyInvalid: "本文は10万字までです。使えない文字が含まれていないかも確かめてください。",
    wikiVersionHint: "第{version}版を編集しています。他の人が先に保存すると、上書きせずにお知らせします。",
    wikiConflict: "他の人が先に保存したため、保存できませんでした。書いていた題と本文は、この画面に残してあります。",
    wikiReadLatest: "今の版を読み直す",
    wikiCompare: "今の版を見る（第{version}版）",
    wikiReadFailed: "今の版を読めませんでした。もう一度試してください。",
    wikiSaved: "保存しました",
    wikiUnchanged: "内容は変わっていません。版は足していません。",
    wikiRateLimited: "保存する回数の上限に達しました。しばらく待ってから、もう一度保存してください。",
    wikiQuota: "組織の容量の上限に達したため保存できません。管理者に相談してください。入力は残してあります。",
    wikiGone: "ページが見つからないため保存できません。入力は残してあります。",
    wikiSaveFailed: "保存できませんでした。入力は残してあります。もう一度試してください。",
    wikiReorder: '並べ替える',
    wikiMoved: '「{title}」を移しました。',
    wikiMoveCycle: '自分自身や子孫のページの下へは移せません。',
    wikiMoveDepth: '子のページを含めて10段を超えるため、移せません。',
    wikiMoveFailed: 'ページを移せませんでした。木を読み直して、もう一度試してください。',
    wikiMoveRoot: '最上段',
    wikiMoveUnchanged: '親は変わっていません。',
    wikiMoveUnavailable: '（10段を超えるため選べません）',
    wikiMoveUnavailableCount: '深さのため選べない親は{count}件です。',
    wikiMoveHint: '子のページも一緒に、同じ Wiki の移す先の末尾へ移します。自分や子孫の下、子を含めて10段を超える場所には移せません。組織とワークスペースの Wiki の間では移せません。',
    wikiDrag: 'ドラッグして移す: {title}',
    wikiDragHint: '上端・下端で並べ替え、中央で子へ移します。ボタンでも移せます。',
    wikiDropChild: '「{title}」の子へ移します',
    wikiDropBefore: '「{title}」の前へ移します',
    wikiDropAfter: '「{title}」の後へ移します',
    wikiDepth: "ページは10段までです。これ以上深い場所には作れません。",
    wikiFrontmatterInvalid: "frontmatter を読めません。本文として表示しています。",
    wikiProperties: "ページの frontmatter（題を除く）",
    wikiPropertyKey: "キー",
    wikiPropertyValue: "値",
    wikiPropertyEmpty: "（空）",
    wikiDiscardTitle: "書きかけを捨てますか",
    wikiDiscard: "捨てて移る",
    wikiKeepWriting: "続けて書く",
    wikiDiscardText: "保存していない題と本文は失われます。",
    wikiPreview: "プレビュー",
    wikiHistory: "版の一覧",
    wikiActions: "操作",
    wikiOpenRevision: "開く",
    wikiOpenRevisionLabel: "開く（第{version}版）",
    wikiViewPast: "この版を見る",
    wikiBackToHistory: "版の一覧へ",
    wikiRestoreConfirm: "戻す",
    wikiHistoryRestoreHint: "前の版を開いて「この版に戻す」を押すと、新しい版として保存され、今の版も一覧に残ります。版の差分は表示しません。",
    wikiRestoreUnchanged: "今の版と同じ内容です。版は足していません。",
    wikiHistoryChanged: "他の人がページを更新しました。ページへ戻って今の版を確かめてください。",
    wikiHistoryGone: "ページが見つからないため戻せませんでした。ページへ戻って確かめてください。",
    wikiRestoreQuota: "組織の容量の上限に達したため戻せません。管理者に相談してください。",
    wikiHistoryHint: "新しい100版まで残ります。前の版を開くと、その題と本文で新しい版として保存できます。",
    wikiBackToPage: "ページへ戻る",
    wikiViewRevision: "この版を見る（第{version}版）",
    wikiCurrentRevision: "今の版",
    wikiRevisionNumber: "第{version}版",
    wikiSavedBy: "保存した人",
    wikiSavedAt: "保存した日時",
    wikiHistoryFailed: "版の一覧を読めませんでした。もう一度試してください。",
    wikiRevisionFailed: "この版を読めませんでした。版の一覧を読み直してください。",
    wikiHistoryLoading: "版を読んでいます",
    wikiRestore: "この版に戻す",
    wikiRestoreTitle: "この版に戻しますか",
    wikiRestoreText: "第{version}版の題と本文で保存します。第{next}版として足されます。",
    wikiRestoreConflict: "他の人が先に保存したため、戻せませんでした。ページへ戻り、今の版を確かめてください。",
    wikiRestored: "第{version}版として保存しました",
    wikiViewingPast: "第{version}版を見ています。",
    wikiViewingRevision: "第{version}版を見ています。今の版は第{current}版です。",
    wikiHistoryRetry: "版の一覧を読み直す",
    wikiRestoreFailed: "戻せませんでした。もう一度試してください。",

    workspaceListToggleLabel: "{workspace}の一覧を開閉", workspaceNavListLabel: "{workspace}の一覧",
    workspaceTabsMore: "その他", workspaceTabsMoreCurrent: "{more} {count}（開いている画面を含む）", workspaceTabsMoreList: "{workspace}のその他の画面",
    workspacePaneHint: "押すと{backlog}を開きます", paneNews: "{app} のニュース", appName: "Banmen",
    paneActivity: "最近の更新", activityEmptyTitle: "まだ更新はありません", activityEmptyText: "{task}・{story}・{epic}の変更とコメントが、ここに新しい順に並びます。", activityEmptyNoWorkspaceText: "{workspace}に所属すると、{task}、{story}、{epic}の更新がここに並びます。",
    activityCreated: "{actor}が作成した", activityUpdated: "{actor}が{fields}を変更した", activityChanged: "{actor}が変更した", activityCompleted: "{actor}が{done}にした", activityReopened: "{actor}が{done}を戻した", activityCommented: "{actor}がコメントした",
    activityMore: "さらに読む", activityLoadFailed: "最近の更新を読み込めませんでした。", activityMoreFailed: "続きを読み込めませんでした。もう一度試してください。",
    workspace: "ワークスペース", inbox: "受信箱", backlog: "バックログ", board: "ボード", sprint: "スプリント", plan: "計画", ganttTab: "ガント", ganttPeriod: "表示する期間", ganttPrevious: "前の週へ", ganttNext: "次の週へ", ganttToday: "今日", ganttOpen: "未完了", epic: "エピック", story: "ストーリー", taskTemplate: "テンプレート",
    menuCollapse: "メニューを閉じる", menuExpand: "メニューを開く", navResize: "メニューの幅", navResizeTip: "ダブルクリックで閉じる", breadcrumb: "パンくず", organizationMoving: "移っています",
    personalOrganizationName: "自分用", dashboardPersonalHome: "ホーム", createPersonalOrganizationAction: "自分用を作る",
    bug: "バグ", issueTask: "タスク", issue: "課題", issueType: "課題の種類", issueTypeUnder: "「{title}」に足す課題の種類",
    task: "サブタスク", archive: "アーカイブ", connection: "接続", sprintGoal: "スプリントゴール", detail: "詳細", ac: "受け入れ基準", due: "期日",
    points: "ポイント", assignee: "担当", category: "区分", capacity: "作業量と基準", over: "超過", done: "完了", column: "列",
    doneToday: "今日の完了", complete: "完了にする", requester: "作成者",
    taskDependencies: "サブタスクの前後関係", taskDependencyPrerequisites: "先に終えるサブタスク", taskDependencyDependents: "このサブタスクを待つサブタスク",
    taskDependencyNone: "なし", taskDependencyChoose: "先に終えるサブタスクを選ぶ", taskDependencySearch: "サブタスクの題", taskDependencySearchButton: "探す",
    taskDependencyCandidate: "候補", taskDependencySelect: "候補を選ぶ", taskDependencyOption: "{title}（{status}）", taskDependencyIncomplete: "未完了",
    taskDependencyNoCandidates: "候補がありません", taskDependencyAdd: "付ける", taskDependencyRemoveLabel: "「{title}」との関係を外す（{relation}）",
    taskDependencyCycle: "この関係を付けると、サブタスクが互いの完了を待つため付けられません。アーカイブや受信箱のサブタスクとの関係も含めて判定します。",
    historyCreated: "作成した", historyUpdated: "変更した", clear: "エピックを完了にする", create: "起票", leader: "リーダー",
    member: "メンバー", dod: "完成の定義", organization: "組織", admin: "管理者", assistant: "アシスタント",
    epicPageRequest: "概要", accountMenuLabel: "{name}。アカウントのメニュー", pageToday: "ホーム", pageMe: "マイプロフィール", pageOrgAdmin: "組織の管理", navInvitationsBadge: "招待 {count}", navInvitationsLabel: "、届いた招待 {count}件", logout: "ログアウト", invitationCountLoading: "招待の件数を読み込んでいます", invitationCountFailed: "招待の件数を読み込めませんでした。",
    logoutMoving: "ログアウトしています", loggedOut: "ログアウトしました。", logoutFailed: "ログアウトできませんでした。時間をおいてもう一度試してください。",
    markdownPlainNote: "整形せずに表示しています", markdownNewTab: "新しいタブで開きます", markdownCodeRegion: "コード",
    termsTitle: "利用規約", privacyTitle: "プライバシーポリシー", retry: "もう一度試す", retrying: "読み込んでいます", retryFailed: "まだ読み込めませんでした",
    reloadPage: "画面を読み直す",
    appVersionMismatch: "画面とサービスの版が異なります。画面を読み直してください。",
    appVersionReloadTitle: "画面を読み直しますか？",
    appVersionReloadWarning: "読み直すと、保存していない入力は失われます。",
    consentTitle: "同意の確認", consentLead: "{app} を使うには、利用規約とプライバシーポリシーを確認してください。", consentVersion: "版: {version}",
    consentCheckLabel: "利用規約とプライバシーポリシーを確認し、同意します", consentSubmit: "同意して進む", consentContinue: "進む",
    consentUpdated: "規約が更新されました。内容を確認し直してください。", consentCurrent: "現在の版に同意しています。",
    consentRecordedAt: "同意した日時:", consentSubmitHint: "利用規約とプライバシーポリシーを確認し、チェックしてください。",
    consentLoadFailed: "同意の状態を読み込めませんでした。もう一度試してください。", consentSubmitting: "同意を記録しています", consentRecordFailed: "同意を記録できませんでした。もう一度試してください。",
    legalRevised: "改定日: {date}", consentRevisedTerms: "利用規約が改められました", consentRevisedPrivacy: "プライバシーポリシーが改められました",
    consentRevisedBoth: "利用規約とプライバシーポリシーが改められました",
    cancel: "やめる",
    issueKeyLabel: "課題 ID",
    issueKeyExactMatch: "課題 ID の完全一致",
    issueSourceKey: "取り込み元: {key}",
    pointRateTitle: "{points}の換算",
    pointRateDescription: "{capacity}で{points}を時間に直す比率です。変更は翌月以降に適用します。",
    pointRateCurrent: "現在は 1 {points}あたり {hours} 時間です。",
    pointRateLastKnown: "前回の確認時は 1 {points}あたり {hours} 時間でした。",
    pointRateStale: "最後に確認できた値と保存済みの変更を表示しています。",
    pointRateNoCurrent: "今月に適用される換算比率はありません。",
    pointRateHours: "1 {points}あたり（時間）",
    pointRateHoursValue: "{hours} 時間",
    pointRateMonth: "適用を始める月",
    pointRateMonthHint: "{month} 以降の月を選べます。入力する場合は YYYY-MM の形にしてください。",
    pointRateHistoryMonth: "適用開始月",
    pointRateScheduled: "適用予定",
    pointRateSave: "換算比率を保存する",
    pointRateSaving: "換算比率を保存しています。",
    pointRateSaved: "換算比率を保存しました。",
    pointRateHoursInvalid: "0 より大きい時間を入力してください。",
    pointRateMonthInvalid: "{month} 以降の月を YYYY-MM の形で入力してください。",
    pointRateMonthStarted: "指定した月はすでに始まっています。{month} 以降の月を選んでください。",
    pointRateLoadFailed: "換算比率を読み込めませんでした。",
    pointRateSaveFailed: "換算比率を保存できませんでした。もう一度試してください。",
    issuePrefixTitle: "課題 ID",
    issuePrefixDescription: "課題に接頭辞と連番を付けます。設定すると既存の課題にも番号が付きます。",
    issuePrefixLabel: "接頭辞",
    issuePrefixHint: "英大文字 2〜10 字。例: SCRUM。設定後は変更できません。",
    issuePrefixInvalid: "英大文字 2〜10 字で入力してください。",
    issuePrefixReview: "設定を確認する",
    issuePrefixConfirmTitle: "課題 ID の接頭辞を設定しますか？",
    issuePrefixConfirmText: "接頭辞を {prefix} に設定し、既存の課題にも {prefix}-1 から番号を付けます。設定後は変更できません。",
    issuePrefixConfirm: "接頭辞を設定する",
    issuePrefixEmpty: "未設定",
    issuePrefixSaving: "接頭辞を設定しています。",
    issuePrefixSaved: "課題 ID の接頭辞を設定しました。",
    boardSearchPlaceholder: "タイトル・課題 ID で探す",
    titleSearchPlaceholder: "タイトルで探す",
    markdownTableRegion: "表", filterLabel: "{backlog}の絞り込み", backlogSearch: "タイトル・課題 ID で探す",
    filterAll: "{label}: すべて", filterMe: "自分", unassigned: "担当なし", leftMember: "（離脱済み）", categoryNone: "{category}なし",
    backlogSummary: "集計", backlogFilters: "絞り込み", backlogFiltersCount: "絞り込み（{count}条件）",
    backlogPriority: "上ほど優先", backlogOrderHelp: "並べ替えの使い方",
    filterNoRepository: "リポジトリなし", filterNoEpic: "{epic}なし", filterClear: "絞り込みを外す",
    backlogFilterOrderNote: "上にあるものほど優先します。絞り込みを外すと並べ替えられます。", backlogNoMatchTitle: "絞り込みに当たるものはありません",
    backlogNoMatchText: "条件を変えるか、絞り込みを外してください。", filterTotalsNote: "{points}と件数は、絞る前の全体の値です",
    filterHiddenCreated: "作りました。絞り込みに当たらないので表示していません",
  };
  const t = (k) => DICT[k] ?? k;

  // ---- 小さな道具 ----
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // 完成の定義。本番はワークスペースの Markdown を Markdown の部品（.doc-box）で描く。見本は箇条書きの Markdown を描いた形。
  // 空なら、完了の列（.dod）にも、バックログの木の上（.dod）にも、完了の操作の横（.done-bar-dod）にも出さない
  const dodDoc = () => `<div class="doc-box"><ul>${D.definitionOfDone.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>`;
  // 線画。装飾なので読み上げから外す（本番の Art.svelte）。種類は art.js の ARTS
  // lead は「最初にやること」の先頭に置く小さい形（.art.is-lead）
  const art = (id, lead) => `<svg class="${lead ? "art is-lead" : "art"}" aria-hidden="true"><use href="#a-${id}"/></svg>`;
  const icon = (id) => `<svg class="ico" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const issueTypeIcons = {
    epic: ["zap", "epic"],
    story: ["bookmark", "story"],
    bug: ["bug", "bug"],
    task: ["square-check", "issueTask"],
    subtask: ["corner-down-right", "task"],
  };
  const storyIconType = (story) => story?.issueType === "issueTask" ? "task" : (story?.issueType || "story");
  function issueTypeIcon(type, label = "accessible", id) {
    const [glyph, word] = issueTypeIcons[type];
    const name = esc(t(word));
    const attrs = label === "accessible" ? ` role="img" aria-label="${name}" title="${name}"`
      : label === "hidden" ? ' aria-hidden="true"' : "";
    const idAttr = id ? ` id="${esc(id)}"` : "";
    return `<span class="issue-type-icon is-${type}"${idAttr}${attrs}>${icon(glyph)}${label === "visible" ? `<span>${name}</span>` : ""}</span>`;
  }
  const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const sumPts = (list) => list.reduce((a, x) => a + (x.pts || 0), 0);

  // ---- データの引き方 ----
  const user = (id) => D.users[id];
  const task = (id) => D.tasks.find((x) => x.id === id) ?? D.inbox.find((x) => x.id === id) ?? D.archive.find((x) => x.id === id);
  const tasksWhere = (pred) => D.tasks.filter(pred);
  function sprintLabel(id) {
    const s = D.sprints[id];
    if (!s) return "";
    return s.name || `${md(s.start)}〜${md(s.end)}`;
  }
  function sprintLabelWithPeriod(id) {
    const s = D.sprints[id];
    if (!s) return "";
    const label = sprintLabel(id);
    return s.name ? `${label}（${md(s.start)}〜${md(s.end)}）` : label;
  }
  function colName(x) {
    if (x.colName) return x.colName;
    const c = D.columns.find((c) => c.id === x.col);
    return c ? (c.done ? t("done") : c.name) : "";
  }
  // 区分は、親のエピック、親のストーリー、タスク自身の順に引き継ぐ
  function categoryOf(x) {
    if (x.story) {
      const st = D.stories[x.story];
      if (st.epic) return { id: D.epics[st.epic].cat, inherited: true };
      return { id: st.cat, inherited: true };
    }
    return x.cat ? { id: x.cat, inherited: false } : null;
  }
  function storyPts(sid) {
    const list = tasksWhere((x) => x.story === sid);
    return { done: sumPts(list.filter((x) => x.doneAt)), all: sumPts(list) };
  }
  function epicPts(eid) {
    const list = tasksWhere((x) => x.story && D.stories[x.story].epic === eid);
    return { done: sumPts(list.filter((x) => x.doneAt)), all: sumPts(list) };
  }
  // 表示する期日。Banmen で振った期日、なければ取り込み元の期限
  function dueOf(x) {
    if (x.due) return { date: x.due, fromSource: false };
    if (x.src && x.src.due) return { date: x.src.due, fromSource: true };
    return null;
  }
  const SRC = {
    backlog: { label: "Backlog の課題", icon: "link" },
    issue: { label: "GitHub の Issue", icon: "git" },
    pr: { label: "GitHub の PR", icon: "git" },
    review: { label: "レビュー依頼", icon: "git" },
  };
  const titleOf = (x) => `${x.src && x.src.kind === "review" ? "レビュー: " : ""}${esc(x.title)}`;

  // ---- 部品 ----
  // 提供された横組みロゴとマーク。名前は隣の視覚的に隠した文字で1回だけ読ませる。
  // 枠の外の紙では白い下地の箱の左端を本文とそろえる。BrandMark.svelte と共通。
  const brandMark = `<span class="brand-art" aria-hidden="true"><img class="brand-mark" src="brand/master/symbol.webp" width="629" height="678" alt=""><span class="brand-name">${t('brandName')}</span></span>`;
  // 上の帯の左端（開閉のボタンの右）のマーク単体。白い下地の枠の中に置く。BrandSymbol.svelte と共通
  const brandSymbol = `<span class="brand-art is-symbol" aria-hidden="true"><img class="brand-mark" src="brand/master/symbol.webp" width="629" height="678" alt=""></span>`;
  // Google の G のロゴ。Google のブランドの決まりの公式の SVG で、形も4色も変えない（本番は GoogleMark.svelte）
  const googleMark = `<svg class="google-mark" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/><path fill="none" d="M0 0h48v48H0z"/></svg>`;
  // GitHub のマーク。Primer Octicons mark-github 19.24.0: https://github.com/primer/octicons/blob/v19.24.0/icons/mark-github-16.svg
  // （MIT; licenses/octicons.txt）。形は変えず、色は文字の色（本番は GithubMark.svelte）
  const githubMark = `<svg class="github-mark" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656"/></svg>`;
  // opts.image はログインの手段の側のアバターの画像の URL（指名する人を確かめるときなど）。画像が読めないときは頭文字に戻す
  // （Avatar.svelte と同じ）。見本の画像は SAMPLE_PHOTO のような架空の data URI にし、外の URL を読まない
  function avatar(name, hue, opts = {}) {
    const label = name ? `${esc(name)}${opts.left ? "（離脱済み）" : ""}` : "担当なし";
    // decorative は読み上げから外す（同じ名前を読む要素の中に置くとき。本番の Avatar の decorative）
    const accessibility = opts.labelled ? ` role="img" aria-label="${label}"` : opts.decorative ? ` aria-hidden="true"` : "";
    // untitled は title を外す（アバターだけを中身にしたボタンで、ボタンの title を隠さないため。本番の Avatar の untitled）
    const title = opts.untitled ? "" : ` title="${label}"`;
    if (!name) return `<span class="avatar is-none ${opts.lg ? "is-lg" : ""}"${title}${accessibility}>?</span>`;
    const initial = esc([...name][0]);
    const inner = opts.image
      ? `<img src="${esc(opts.image)}" alt="" referrerpolicy="no-referrer" data-initial="${initial}" onerror="this.replaceWith(document.createTextNode(this.dataset.initial))">`
      : initial;
    return `<span class="avatar ${opts.lg ? "is-lg" : ""} ${opts.left ? "is-left" : ""}" style="--h:${hue}"${title}${accessibility}>${inner}</span>`;
  }
  // 見本のアバターの画像（架空の人の絵。data URI なので外へ通信しない）と、読み込めない画像（頭文字に戻る例）
  const SAMPLE_PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="#c9a24b"/><circle cx="18" cy="14" r="6" fill="#fffaf0"/><path d="M6 33c1-8 6-11 12-11s11 3 12 11z" fill="#fffaf0"/></svg>')}`;
  const BROKEN_PHOTO = "data:image/png;base64,AAAA";
  function avatarOf(uid, opts = {}) {
    if (!uid) return avatar(null, 0, opts);
    const u = user(uid);
    return avatar(u.name, u.hue, { ...opts, left: u.left });
  }
  function pts(p) {
    return p == null
      ? `<span class="pts is-none" title="未見積もり">未</span>`
      : `<span class="pts" title="${t("points")} ${p}">${p}</span>`;
  }
  function dueChip(due, opts = {}) {
    if (!due) return "";
    const src = opts.fromSource ? "（取り込み元）" : "";
    if (opts.done) return `<span class="chip">${icon("clock")}${md(due)}${src}</span>`;
    if (due < D.today) return `<span class="chip is-danger">${icon("alert")}${t("due")}切れ ${md(due)}${src}</span>`;
    if (due === D.today) return `<span class="chip is-warn">${icon("clock")}今日まで${src}</span>`;
    if (due <= D.weekEnd) return `<span class="chip is-warn">${icon("clock")}今週 ${md(due)}${src}</span>`;
    return `<span class="chip">${icon("clock")}${md(due)}${src}</span>`;
  }
  function taskDue(x) {
    const d = dueOf(x);
    return d ? dueChip(d.date, { fromSource: d.fromSource, done: !!x.doneAt }) : "";
  }
  function issueKey(x, id) {
    return `<span class="source-key"${id ? ` id="${esc(id)}"` : ""} data-issue-key="${esc(x.issue_key)}"><span class="visually-hidden">${t("issueKeyLabel")} </span>${esc(x.issue_key)}</span>`;
  }
  function sourceKey(x) {
    return x.src ? `<span class="source-key">${icon(SRC[x.src.kind].icon)} ${esc(x.src.key)}</span>` : "";
  }
  // リポジトリ。行とカードでは名前の印、起票と詳細と受信箱では1回押して選ぶボタンの並び
  // 区分とリポジトリの名前の印（本番の DefinitionChip）。長い名前は折り返す（.chip.is-name）。種類は見えない文字で読み上げに添える
  function nameChip(iconName, kind, name) {
    return `<span class="chip is-name">${icon(iconName)}<span><span class="visually-hidden">${kind}：</span>${esc(name)}</span></span>`;
  }
  function repoTag(x) {
    return x.repo ? nameChip("git", "リポジトリ", D.repositories[x.repo].name) : "";
  }
  function categoryTag(id) {
    return id ? nameChip("tag", t("category"), D.categories[id].name) : "";
  }
  // 入っているスプリント（本番の DefinitionChip の sprint）。名前が無ければ期間
  function sprintTag(x) {
    if (!x.sprint || !D.sprints[x.sprint]) return "";
    const s = D.sprints[x.sprint];
    if (s.name) return nameChip("calendar", t("sprint"), s.name);
    // 名前の無いスプリントは期間を等幅（.mono）で出す
    return `<span class="chip is-name">${icon("calendar")}<span><span class="visually-hidden">${t("sprint")}：</span><span class="mono">${md(s.start)}〜${md(s.end)}</span></span></span>`;
  }
  // 区分の選択欄（本番のエピック、ストーリー、起票のダイアログと、引き出し）。先頭が「区分なし」
  function categorySelect(id, current, readOnly) {
    if (readOnly) return `<span>${current ? esc(D.categories[current].name) : `${t("category")}なし`}</span>`;
    return `<select class="select" id="${id}"><option value="">${t("category")}なし</option>${Object.entries(D.categories).map(([cid, c]) => `<option value="${cid}" ${cid === current ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>`;
  }
  function repoPicker(name, current, opts = {}) {
    const ids = Object.keys(D.repositories);
    const sel = current !== undefined ? current : ids.length === 1 ? ids[0] : null;
    const item = (id, label) => `<label><input type="radio" name="${name}" value="${id || ""}" ${opts.for ? `data-repo-for="${opts.for}"` : ""} ${sel === id ? "checked" : ""}><span>${esc(label)}</span></label>`;
    return `<div class="segmented" role="radiogroup" aria-label="リポジトリ">${item(null, "なし")}${ids.map((id) => item(id, D.repositories[id].name)).join("")}</div>`;
  }
  function taskFlags(x, showCarry = true) {
    const carried = showCarry && x.todayOn && x.todayOn < D.today && !x.doneAt;
    return `${carried ? `<span class="chip is-carry">${icon("redo")}持ち越し</span>` : ""}
      ${x.srcDone && !x.doneAt ? `<span class="chip is-ok">${icon("check")}取り込み元で完了</span>` : ""}`;
  }
  const stamped = new Set();
  function doneControl(x, opts = {}) {
    return x.doneAt
      ? `<span class="hanko ${stamped.has(x.id) ? "is-new" : ""}" role="img" aria-label="${t("done")}">${icon("check")}</span>${opts.card ? "" : `
         <button class="link-btn" type="button" data-undo="${x.id}" aria-label="${t("done")}を戻す: ${esc(x.title)}" aria-disabled="false">戻す</button>`}`
      : opts.card ? "" : `<button class="done-btn" type="button" data-done="${x.id}" aria-label="${t("complete")}" title="${t("complete")}">${icon("check")}</button>`;
  }

  // 行の「⋯」のメニュー（.row-menu）。完了の丸のほかの操作（今日やる、並べ替え、親を移す、削除）をまとめる。
  // 広い幅ではホバーと行の中のフォーカスで「⋯」が出て、760px 以下と pointer: coarse では常に出して 44px 四方にする。
  // items: [{ attr, label, icon, danger, disabled, reason }]。attr は既存の操作の属性（data-order="up" など）をそのまま渡す。
  // reason は押せない理由の文（本番の RowMenu の reason）。aria-disabled にし、title と見えない文で理由を示し、押すと理由をトーストで知らせる
  let rowMenuSequence = 0;
  function rowMenu(title, items, owner = "") {
    const buttons = items.map((it) => {
      if (it.reason) {
        const id = `row-menu-reason-${++rowMenuSequence}`;
        return `<li role="none"><button class="menu-item" type="button" role="menuitem" aria-disabled="true" aria-describedby="${id}" title="${esc(it.reason)}" data-menu-reason="${esc(it.reason)}">${icon(it.icon)}<span>${it.label}</span></button><span class="visually-hidden" id="${id}">${esc(it.reason)}</span></li>`;
      }
      return `<li role="none"><button class="menu-item${it.danger ? " is-danger" : ""}" type="button" role="menuitem" ${it.attr}${it.disabled === undefined ? "" : ` aria-disabled="${it.disabled}"`}>${icon(it.icon)}<span>${it.label}</span></button></li>`;
    }).join("");
    return `<span class="row-menu"><button class="icon-btn row-menu-btn" type="button" data-row-menu${owner ? ` data-menu-for="${owner}"` : ""} aria-haspopup="menu" aria-expanded="false" aria-label="操作: ${esc(title)}" title="操作">${icon("more")}</button>` +
      `<ul class="account-menu-list row-menu-list" role="menu" aria-label="操作: ${esc(title)}" hidden>${buttons}</ul></span>`;
  }
  // 並べ替えの操作を、メニューの項目の形にする
  function orderItems(order) {
    const item = (name, label, disabled) => ({ attr: `data-order="${name}"`, label, icon: name, disabled: disabled === undefined ? undefined : Boolean(disabled) });
    return [
      ...(order.across ? [item("left", `前の${t("column")}へ`, order.across.first)] : []),
      item("up", "上へ", order.first), item("down", "下へ", order.last),
      ...(order.across ? [item("right", `次の${t("column")}へ`, order.across.last)] : []),
      ...(order.parent ? [item("swap", "親を移す")] : []),
    ];
  }
  // 空の行（.draft-row）。題だけを打って Enter で足す。kind は root（親なし）、story（ストーリーの下）、col（スプリントの列）
  // lead は題の欄の前に置く部品（バックログの木の末尾の、種類の選択。draftKindRow）
  const storyTitleHint = (draft) => t(draft ? "storyTitleDraftHint" : "storyTitleHint").replace("{example}", t("storyTitleExample"));
  function draftRow(kind, key, label, placeholder, lead, issueType, action = "") {
    const id = `draft-${kind}-${key}`;
    const story = issueType === "story";
    const example = draftTitlePlaceholder(key, issueType, placeholder ?? `${label}（題を打って Enter）`);
    const hintId = `${id}-hint`;
    const draftInput = kind === "insert" ? "data-gantt-insert-title" : `data-draft="${kind}:${key}"`;
    return `<div class="draft-row${lead ? " is-lead" : ""}" data-draft-row>${icon("plus")}${lead || ""}<label class="visually-hidden" for="${id}">${esc(label)}</label>` +
      `<input class="input" id="${id}" ${draftInput} placeholder="${esc(example)}" autocomplete="off" enterkeyhint="done"${story ? ` aria-describedby="${hintId}"` : ""}>` +
      `${action}${issueType ? `<p class="field-hint draft-hint${kind === "new-story" ? " draft-hint-on-focus" : ""}" id="${hintId}"${story ? "" : " hidden"}>${esc(storyTitleHint(true))}</p>` : ""}</div>`;
  }
  // バックログの木の末尾の、種類（エピック、ストーリー、タスク）を選べる1つの空の行（本番の木の末尾の DraftRow。#1645）。
  // 選んだ種類で欄の案内文と読み上げの名前が変わり、題の書きかけは残る。既定はタスク
  let draftKind = "task";
  const draftKindWords = (backlog) => ({
    epic: t("epic"), story: t("story"),
    ...(backlog ? { bug: t("bug"), issueTask: t("issueTask") } : {}), task: t("task"),
  });
  function draftTitlePlaceholder(key, kind, fallback) {
    if (key === "gantt-gap") return t("ganttInsertPlaceholder");
    return kind === "story" ? t("storyTitleExample") : fallback;
  }
  function draftKindRow() {
    const words = draftKindWords(true);
    const selected = words[draftKind] ? draftKind : "task";
    const radios = `<div class="segmented" role="radiogroup" aria-label="足す種類">${Object.entries(words).map(([k, label]) =>
      `<label><input type="radio" name="draft-kind" value="${k}" data-draft-kind${k === selected ? " checked" : ""}><span>${esc(label)}</span></label>`).join("")}</div>`;
    return draftRow("kind", "root", `${words[selected]}を足す`, undefined, radios, selected);
  }
  // ボードの列の末尾の空の行の下に並べる、作る前に選ぶ担当と期日のチップ（.draft-attrs。本番の DraftAttrs。#1501）。
  // 選んだ値は見本の中の draftChoices に列ごとに持ち、題を打って Enter で作ると、そのタスクに付けて空に戻す
  const draftChoices = {};
  function draftAttrs(key, column) {
    const choice = draftChoices[key] || {};
    const x = { id: `draft-col-${key}`, who: choice.who || null, due: choice.due || null };
    return `<div class="draft-attrs" role="group" aria-label="作る${t("task")}の${t("assignee")}と${t("due")}: ${esc(column || key)}">${attrChip(x, "who", { search: true })}${attrChip(x, "due")}</div>`;
  }
  // 属性のチップ。タスクの属性（期日、リポジトリ、区分、ポイント、担当）を、行のチップを押して後から決める。値がなければ薄い破線の形（未設定）。
  // 押すと値の一覧（行の「⋯」と同じメニュー）が開き、選ぶと見本の中で保存する。押せるチップは題の後ろに下向きの山形を置く。
  // opts.search は、担当の一覧を絞り込みの欄つきの窓（role="dialog"）に入れ、先頭に「自分に割り当てる」を置く（本番の AttrChip の searchable。ボードのカード）。
  // 打った文字を含む候補だけを残し、絞り込んでいる間は「自分に割り当てる」を隠す
  let attrChipSequence = 0;
  function attrChip(x, name, opts = {}) {
    const isPts = name === "pts", isWho = name === "who";
    const member = x.who ? user(x.who) : null;
    const cat = categoryOf(x);
    const config = {
      pts: { label: t("points"), current: x.pts == null ? "" : String(x.pts), options: [["", "未見積もり"], ...[0, 1, 2, 3, 5, 8, 13].map((v) => [String(v), `${v} pt`])] },
      who: { label: t("assignee"), current: x.who || "", options: [["", `${t("assignee")}なし`], ...Object.entries(D.users).filter(([, u]) => !u.left).map(([id, u]) => [id, u.name])] },
      due: { label: t("due"), current: dueOf(x)?.date || "", options: [["", "期日なし"], [D.today, "今日まで"], [D.weekEnd, "今週まで"]] },
      repo: { label: "リポジトリ", current: x.repo || "", options: [["", "リポジトリなし"], ...Object.entries(D.repositories).map(([id, r]) => [id, r.name])] },
      cat: { label: t("category"), current: cat?.id || "", options: [["", "区分なし"], ...Object.entries(D.categories).map(([id, c]) => [id, c.name])] },
    }[name];
    const { label, current, options } = config;
    const set = current !== "";
    if (isWho && member?.left) options.push([x.who, `${opts.text || member.name}${t("leftMember")}`]);
    const shown = set ? (name === "who" ? `${opts.text || member.name}${member.left ? t("leftMember") : ""}` : options.find(([value]) => value === current)?.[1] || current) : label;
    const locked = x.doneAt && (isPts || isWho) ? t(isPts ? "taskSaveConflict" : "taskAssigneeDone").replace("{task}", t("task")).replace("{done}", t("done")).replace(isPts ? "{points}" : "{assignee}", label) : name === "cat" && cat?.inherited ? "親から引き継いだ区分" : name === "due" && dueOf(x)?.fromSource ? "取り込み元の期日" : null;
    // icon はガントの担当（本番の AttrChip の iconOnly）。ボタンはアバターだけで、一覧は担当なし、自分（「<名前>（自分）」）、ほかの人の順に、
    // 行の頭にアバターを付け、選んでいる印は右端に置く
    const iconOnly = Boolean(opts.icon && isWho);
    if (iconOnly) {
      const me = options.findIndex(([value]) => value === D.me);
      if (me > 0) options.splice(1, 0, [D.me, t("assigneeMe").replace("{name}", options.splice(me, 1)[0][1])]);
    }
    const search = Boolean((opts.search || iconOnly) && isWho);
    const items = (search && !iconOnly ? `<li role="none" data-chip-action><button class="menu-item" type="button" role="menuitem" data-chip-set="${x.id}:${name}:${D.me}"><span>${t("assignToMe")}</span></button></li>` : "") +
      options.map(([value, text]) => `<li role="none"><button class="menu-item" type="button" role="menuitemradio" aria-checked="${value === current}" data-chip-set="${x.id}:${name}:${value}" data-chip-value="${esc(value)}" data-chip-text="${esc(text)}">${iconOnly ? `${avatarOf(value, { untitled: true, decorative: true })}<span>${esc(text)}</span>${value === current ? `<span class="menu-item-end">${icon("check")}</span>` : ""}` : `${value === current ? icon("check") : ""}<span>${esc(text)}</span>`}</button></li>`).join("");
    const state = opts.state || "ready";
    const pending = state === "loading" ? `<li role="none"><button class="menu-item" type="button" role="menuitem" aria-disabled="true">${t("loading")}</button></li>` : `<li role="none"><button class="menu-item" type="button" role="menuitem" data-chip-retry>${t("assigneeCandidatesFailed").replace("{assignee}", t("assignee"))}。${t("retry")}</button></li>`;
    const reasonId = `chip-reason-${x.id}-${name}-${++attrChipSequence}`;
    const menu = `<ul class="${search ? "attr-search-list" : "account-menu-list row-menu-list"}" role="menu" aria-label="${label}を選ぶ" aria-busy="${state === "loading"}"${state === "failed" ? ` data-ready-items="${esc(items)}"` : ""}${search ? "" : " hidden"}>${state === "ready" ? items : pending}</ul>`;
    const popup = search
      ? `<div class="account-menu-list row-menu-list attr-panel attr-search" role="dialog" aria-label="${label}を選ぶ" hidden><input class="input" type="search" autocomplete="off" data-chip-search aria-label="${t("attrSearchLabel").replace("{attr}", label)}" placeholder="${t("attrSearchLabel").replace("{attr}", label)}"><p class="action-note" data-chip-search-empty hidden>${t("attrSearchEmpty")}</p>${menu}</div>`
      : menu;
    const iconShown = set ? shown : `${t("assignee")}なし`;
    const button = iconOnly
      ? `<button class="attr-icon-btn" type="button" data-chip-for="${x.id}:${name}" ${locked ? `aria-disabled="true" aria-describedby="${reasonId}"` : `data-row-menu aria-haspopup="dialog" aria-expanded="false"`} aria-label="${label}: ${set ? esc(shown) : "未設定"}" title="${esc(locked ? `${iconShown} — ${locked}` : iconShown)}">${avatarOf(set ? x.who : null, { untitled: true, decorative: true })}</button>`
      : `${isWho && set ? avatarOf(x.who) : ""}<button class="chip chip-btn${set ? "" : " is-unset"}" type="button" data-chip-for="${x.id}:${name}" ${locked ? `aria-disabled="true" aria-describedby="${reasonId}"` : `data-row-menu aria-haspopup="${search ? "dialog" : "menu"}" aria-expanded="false"`} aria-label="${label}: ${set ? esc(shown) : "未設定"}" title="${esc(locked ? `${shown} — ${locked}` : shown)}"><span class="chip-text">${esc(shown)}</span>${locked ? "" : icon("chevron")}</button>`;
    return `<span class="row-menu attr-chip${isPts ? " is-points" : ""}">${button}` +
      (locked ? `<span class="visually-hidden" id="${reasonId}">${locked}</span>` : popup) + `</span>`;
  }

  // 行のチップの状態の見本（本番の AttrChip と同じ形）。実データと混ぜず、値の選択もこの領域だけで終える。
  function attrChipExamples() {
    const left = Object.keys(D.users).find((id) => D.users[id].left);
    const example = { id: "preview", who: left, pts: 5 };
    return `<details class="attr-chip-examples"><summary>行のチップの状態</summary><div class="book">` +
      [["locked", "完了した行", { ...example, doneAt: "2026-11-01" }, {}],
       ["loading", "候補の読み込み中", example, { state: "loading" }],
       ["failed", "候補の読み込み失敗（もう一度試すで復帰）", example, { state: "failed" }],
       ["left", "離脱済みの担当", example, {}],
       ["long", "長い名前・320px・文字150%", example, { text: "長い担当名を持つメンバーの名前を省略して表示する見本" }],
       ["icon", "ガントの担当（アイコンだけ。押すと担当なし、自分、ほかの人の一覧）", { ...example, who: D.me }, { icon: true }],
       ["icon-unset", "ガントの担当（担当なし）", { ...example, who: null }, { icon: true }],
       ["icon-locked", "ガントの担当（完了した行。押せない）", { ...example, who: D.me, doneAt: "2026-11-01" }, { icon: true }]]
      .map(([key, title, x, opts]) => `<div class="entry" data-chip-example="${key}"><span>${title}</span><div class="entry-end">${attrChip({ ...x, id: `preview-${key}` }, "pts")}${attrChip({ ...x, id: `preview-${key}` }, "who", opts)}</div></div>`).join("") + `</div></details>`;
  }

  // 行の先頭のつまみ（飾りで、aria-hidden）。order を渡した行（書き込めるとき）だけに付く。
  // off が真なら、つかめない行（完了にした直後の行）の列だけを空ける。狭い幅と指の画面では CSS が隠す
  function gripCell(off) {
    return `<span class="grip${off ? " is-off" : ""}" aria-hidden="true">${off ? "" : icon("grip")}</span>`;
  }
  // 落とす位置の印とつかんだ行の状態を、行の属性に写す。mark: { drop: "before" | "after" | "into", state: "is-dragging" | "is-dropped" }
  function dropAttr(mark) {
    return mark && mark.drop ? ` data-drop="${mark.drop}"` : "";
  }

  // 台帳の1行。opts: showWs, showAssignee（アバターのオプションも渡せる）, showSprint（入っているスプリントの印）,
  // showParent, showStatus, showCarry, showCategory（既定 true）,
  // order（並べ替えの操作。{ first, last, parent, across }。「⋯」のメニューに入る）,
  // mark（ドラッグの状態。dropAttr）
  function entry(x, opts = {}) {
    const showParent = opts.showParent !== false;
    const parent = x.story ? D.stories[x.story].title : null;
    // 並べ替えのある行（バックログの木）は、完了の丸と「⋯」だけを出す。今日やる、並べ替え、削除は「⋯」に入れ、ポイントと担当はチップで後から決める
    const compact = Boolean(opts.order) && !x.doneAt;
    const lead = opts.lead !== undefined ? opts.lead : compact ? `<span aria-hidden="true"></span>`
      : `<button class="sun" type="button" data-sun="${x.id}" aria-pressed="${x.todayOn === D.today}" aria-label="今日やる: ${esc(x.title)}" title="今日やる" aria-disabled="false">${icon("sun")}</button>`;
    const title = opts.noLink ? `<span class="entry-title">${titleOf(x)}</span>` : `<a class="entry-title" href="#" data-task="${x.id}">${titleOf(x)}</a>`;
    const mark = opts.mark || {};
    return `<div class="entry ${x.doneAt ? "is-done" : ""}${opts.order ? " has-grip" : ""}${compact ? " has-attrs" : ""}${mark.state ? ` ${mark.state}` : ""}"${dropAttr(mark)}>
      ${opts.order ? gripCell(Boolean(x.doneAt)) : ""}${lead}
      <div class="entry-main">
        <span class="issue-type-title">${issueTypeIcon("subtask")}${opts.showIssueKey !== false && x.issue_key ? issueKey(x) : ""}${title}</span>
        <span class="entry-meta">
          ${opts.showWs ? `<span class="tag">${esc(D.workspaces[x.ws].name)}</span>` : ""}
          ${showParent && parent ? `<span class="props-note issue-type-title">${issueTypeIcon(storyIconType(D.stories[x.story]))}<span><span class="visually-hidden">${esc(t("taskParentTitle").replace("{title}", () => parent))}</span><span aria-hidden="true">${esc(parent)}</span></span></span>` : ""}
          ${opts.showSprint ? sprintTag(x) : ""}${compact ? "" : repoTag(x)}${!compact && !x.story && opts.showCategory !== false ? categoryTag(x.cat) : ""}${sourceKey(x)}
          ${compact && x.todayOn === D.today ? `<span class="entry-today">${icon("sun")}今日やる</span>` : ""}${opts.showStatus === false ? "" : x.doneAt ? `<span>${t("done")} ${esc(x.doneAt)}</span>` : colName(x) ? `<span class="status-dot">${esc(colName(x))}</span>` : ""}
          ${taskFlags(x, opts.showCarry)}${opts.meta ? opts.meta(x) : ""}
        </span>
      </div>
      <div class="entry-end"><div class="entry-attributes"><div class="entry-chips"${compact ? ` role="group" aria-label="${esc(x.title)}"` : ""}>${compact ? attrChip(x, "due") + attrChip(x, "repo") + attrChip(x, "cat") : taskDue(x)}${opts.hidePts ? "" : compact ? attrChip(x, "pts") : pts(x.pts)}${opts.showAssignee ? (compact ? attrChip(x, "who") : avatarOf(x.who, opts.showAssignee)) : ""}</div></div><div class="entry-actions">${compact ? rowMenu(x.title, [
        { attr: `data-sun="${x.id}"`, label: x.todayOn === D.today ? "今日やるを外す" : "今日やる", icon: "sun" },
        ...orderItems(opts.order),
        convertItem("task", x.id),
        { attr: `data-task-delete="${x.id}"`, label: `この${t("task")}を削除する`, icon: "trash", danger: true },
      ], x.id) : ""}${opts.actions ? opts.actions(x) : doneControl(x)}</div></div>
    </div>`;
  }
  // opts.empty があれば、空のときに台帳の代わりに出す（emptyState で作る）
  function book(list, opts = {}) {
    if (!list.length && opts.empty) return opts.empty;
    return `<div class="book${opts.compact ? " is-compact" : ""}">${list.length ? list.map((x) => entry(x, opts)).join("") : `<div class="book-empty">ありません</div>`}</div>`;
  }
  // 空の状態。何が出る場所かと、次に何をすればよいかを書く。actions は押す操作の HTML。
  // title と text も HTML として埋め込むので、利用者のデータは esc してから渡す
  function emptyState(ic, title, text, actions = "", artName) {
    return `<div class="empty">${artName ? art(artName) : icon(ic)}<b>${title}</b>${text ? `<span>${text}</span>` : ""}${actions ? `<div class="form-actions">${actions}</div>` : ""}</div>`;
  }

  // 最初にやること。済んだかは今のデータから決まるので、閉じた印を持たない。
  // 必須の手順がすべて済むと出さない。opts.preview はカタログ用で、最初の手順だけ済んだ形で出す。
  // title と note は HTML として埋め込む。利用者のデータは esc してから渡す
  const FIRST_STEPS = {
    member: () => [
      { title: `${t("workspace")}「${esc(firstWsName())}」に入る`, note: `この${t("workspace")}の${t("backlog")}と${t("sprint")}を使えます。`, done: true },
      // 取り込み元だけで回す人は起票者にならないので、接続の登録でも済んだことにする
      { title: `自分の${t("task")}を用意する`, done: D.tasks.some((x) => x.creator === D.me) || D.connections.some((c) => c.owner === D.me),
        note: `「${t("create")}」で作るか、Backlog や GitHub を${t("connection")}として登録して、自分の担当分を${t("inbox")}に取り込みます。`,
        action: (p) => `<button class="btn is-sm ${p}" type="button" data-dialog="createTask">${icon("plus")}${t("create")}</button>
          <a class="btn is-sm" href="${firstHref("connections.html")}">${t("connection")}を登録する</a>` },
      { title: `今日やる${t("task")}に印を付ける`, optional: true, done: D.tasks.some((x) => x.who === D.me && x.todayOn),
        note: `${t("backlog")}や${t("sprint")}の行の左端にある太陽を押すと、この画面の「今日やると決めたもの」に並びます。印を付けた日が過ぎても、完了にするか印を外すまで持ち越します。`,
        action: (p) => `<a class="btn is-sm ${p}" href="${firstHref("backlog.html")}">${t("backlog")}を開く</a>` },
    ],
    leader: () => [
      { title: `${t("workspace")}「${esc(firstWsName())}」の${t("leader")}になる`, note: `${t("member")}の招待と、${t("backlog")}の準備を進められます。`, done: true },
      { title: "メンバーを招待する", optional: true, done: D.invitations.length > 0 || D.members.filter((m) => !m.left).length > 1,
        note: `GitHub のユーザー名か Google のメールアドレスで招待し、${t("organization")}の URL（Google なら招待の URL）を本人に伝えます。Banmen は招待をメールで送りません。`,
        action: (p) => `<a class="btn is-sm ${p}" href="${firstHref("members.html")}">メンバーを招待する</a>` },
      { title: `${t("backlog")}に最初の${t("task")}を入れる`, done: D.tasks.some((x) => x.ws === D.workspace),
        note: `「${t("create")}」で作るか、${t("inbox")}に届いたものを入れます。メンバーが入る前に並べておくと、何から始めるかが伝わります。`,
        action: (p) => `<button class="btn is-sm ${p}" type="button" data-dialog="createTask">${icon("plus")}${t("create")}</button>` },
      { title: `最初の${t("sprint")}を作って始める`, optional: true,
        done: Object.values(D.sprints).some((s) => s.ws === D.workspace && s.status !== "planned"),
        note: `${t("plan")}の画面で期間を決め、${t("backlog")}から${t("task")}を入れて始めます。${t("sprint")}を回さないなら要りません。`,
        action: (p) => `<a class="btn is-sm ${p}" href="${firstHref("plan.html")}">${t("plan")}を開く</a>` },
    ],
    admin: () => [
      { title: `${t("organization")}「${esc(D.organizations[0].name)}」の${t("admin")}になる`, note: `運用者が${t("organization")}を作り、あなたを指名しました。`, done: true },
      { title: `最初の${t("workspace")}を作る`, done: D.admin.workspaces.length > 0,
        note: `チームや用途ごとに作ります。作るときに最初の${t("leader")}を選びます。自分でもかまいません。`,
        action: (p) => `<button class="btn is-sm ${p}" type="button" data-dialog="createWorkspace">${icon("plus")}${t("workspace")}を作る</button>` },
      { title: "メンバーを招待する", optional: true, done: D.admin.users.length > 1,
        note: `招待は${t("workspace")}の中で${t("leader")}が行います。自分を${t("leader")}にしたら、作った${t("workspace")}のメンバーの画面から招待します。` },
      { title: `${t("organization")}の休日を登録する`, optional: true, done: D.admin.holidays.length > 0,
        note: `祝日などを貼り付けて、まとめて登録します。${t("capacity")}の稼働日から除きます。`,
        action: (p) => `<a class="btn is-sm ${p}" href="${firstHref("admin.html")}">組織の管理を開く</a>` },
    ],
  };
  const FIRST_HINT = {
    // 一般の一言は、マイプロフィールに1日の基準と稼働する曜日の欄が入る（#66）まで出さない（本番の FirstSteps と同じ）
    member: () => "",
    leader: () => `${t("column")}、${t("detail")}の決まった欄は、作ったときの既定のままです。変えるときは<a href="${firstHref("settings.html")}">設定</a>で変えます。`,
    admin: () => "",
  };
  function firstWsName() { const ws = Object.values(D.workspaces)[0]; return ws ? ws.name : ""; }
  function firstSteps(role, opts = {}) {
    const steps = FIRST_STEPS[role]().map((s, i) => ({ ...s, done: opts.preview ? i === 0 : s.done }));
    if (steps.every((s) => s.done || s.optional)) return "";
    // 主ボタンは、まだ済んでいない最初の必須の手順にだけ付ける
    const next = steps.findIndex((s) => !s.done && !s.optional && s.action);
    const hint = FIRST_HINT[role]();
    return `<section class="panel" aria-labelledby="first-steps-${role}">
      <div class="panel-title">${art("map", true)}<b id="first-steps-${role}">最初にやること</b>${steps.filter((s) => s.done).length} / ${steps.length} 済み</div>
      <ol class="steps">${steps.map((s, i) => `<li class="step ${s.done ? `is-done${opts.motionPreview ? " is-new" : ""}` : ""}"><div class="step-body">
        <span class="step-title">${s.title}${s.optional ? ` <span class="chip">任意</span>` : ""}</span>
        <span class="action-note">${s.note}</span>
        ${!s.done && s.action ? `<div class="form-actions">${s.action(i === next ? "is-primary" : "")}</div>` : ""}
      </div></li>`).join("")}</ol>
      ${hint ? `<p class="panel-note">${hint}</p>` : ""}
    </section>`;
  }
  // level は見出しの段（既定は 2。面の中に置く節は 3）
  function section(id, title, count, body, hint = "", level = 2) {
    return `<section class="section" aria-labelledby="${id}">
      <div class="section-head"><h${level} class="section-title" id="${id}">${title}</h${level}>${count != null ? `<span class="section-count">${count} 件</span>` : ""}${hint ? `<span class="section-hint">${hint}</span>` : ""}</div>
      ${body}
    </section>`;
  }
  function foldedSection(id, title, count, body, level = 2) {
    return `<details class="section is-folded"><summary class="section-head"><h${level} class="section-title" id="${id}">${title}</h${level}><span class="section-count">${count} 件</span><span class="section-hint">開くと一覧を表示</span></summary>${body}</details>`;
  }
  // 面（.pane。見出しと中身を持つ枠）。id は見出しと結ぶ（aria-labelledby）。count は見出しの横の件数、hint は補足、busy は中身を読み込んでいる間の aria-busy。
  // title と hint は HTML として埋め込むので、辞書の文言だけを渡す（利用者のデータは入れない）。body は呼び出し側で esc してから渡す
  function pane(id, title, body, { count = null, hint = "", busy = false } = {}) {
    return `<section class="pane" aria-labelledby="${id}">
      <div class="pane-head"><h2 class="pane-title" id="${id}" tabindex="-1">${title}</h2>${count != null ? `<span class="pane-count">${count} 件</span>` : ""}${hint ? `<span class="pane-hint">${hint}</span>` : ""}</div>
      <div class="pane-body"${busy ? ' aria-busy="true"' : ""}>${body}</div>
    </section>`;
  }
  // 面の中の、押すと移る行の一覧。rows は { href, name, role } の配列（role は leader か member）
  function paneList(rows) {
    return `<ul class="pane-list">${rows.map((r) => `<li><a class="pane-link" href="${esc(r.href)}"><b>${esc(r.name)}</b><span class="pane-link-role">${esc(t(r.role))}</span>${icon("chevron")}</a></li>`).join("")}</ul>`;
  }
  // 面の中の、ニュースの一覧。items は { date, title, body, href? } の配列で、新しい順に5件まで出す（本番は src/lib/news.ts の latestNews）。
  // 題は h3。href は src/lib/news.ts の isNewsHref と同じ形（https:// で始まり、正規化しても変わらず、ユーザー情報が無い）のときだけリンクにし、
  // 新しいタブで開いて、題の文字の末尾に external の印を添える。日付、題、本文は書いたまま出す（esc する）
  function isNewsHref(href) {
    if (typeof href !== "string" || !href.startsWith("https://")) return false;
    try { const u = new URL(href); return u.href === href && u.username === "" && u.password === ""; } catch { return false; }
  }
  function newsList(items) {
    // 5 は src/lib/news.ts の NEWS_LIMIT と同じ値
    const rows = [...items].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 5);
    return `<ul class="news-list">${rows.map((n) => `<li class="news-item"><time class="news-date" datetime="${esc(n.date)}">${esc(n.date)}</time><h3 class="news-title">${
      isNewsHref(n.href)
        ? `<a class="news-link" href="${esc(n.href)}" target="_blank" rel="external noopener noreferrer"><span>${esc(n.title)}${icon("external")}</span><span class="visually-hidden"> ${t("markdownNewTab")}</span></a>`
        : esc(n.title)
    }</h3><p class="news-body">${esc(n.body)}</p></li>`).join("")}</ul>`;
  }
  // ダッシュボード。main は左の列の面、side は右の列の面（空なら右の列を置かない。広い幅では右の列の幅だけが空く）
  function dashboard(main, side = "") {
    return `<div class="dashboard"><div class="dashboard-main">${main}</div>${side ? `<div class="dashboard-side">${side}</div>` : ""}</div>`;
  }
  // 最近の更新の面の中身（.activity）。days は { label, rows } の配列（日付ごとの区分。新しい順）。
  // 行の org は全組織のダッシュボード（/）だけで渡す組織の名前（自分用は「自分用」）。ワークスペースの名前の前に札で出す。
  // rows は { href, title, text, body, truncated, kind, ws, time, at } の配列。text はした人とした内容の文、body はコメントの本文の先頭（あるときだけ）、
  // kind は task、story、epic、at は ISO の日時。more が真なら「さらに読む」を出し、moreFailed が真ならその上に続きを読めなかった案内を出す。
  // 空の案内、読み込み中の骨組み、失敗の案内は呼び出し側が置く（カタログの「面とダッシュボード」）
  function activity(days, { more = false, moreFailed = false } = {}) {
    const row = (r) => `<li><a class="activity-row" href="${esc(r.href)}">
        <span class="issue-type-title">${issueTypeIcon(r.kind === "task" ? "subtask" : r.kind)}<b class="activity-title">${esc(r.title)}</b></span>
        <span class="activity-text">${esc(r.text)}</span>
        ${r.body ? `<span class="activity-body">${esc(r.body)}${r.truncated ? "…" : ""}</span>` : ""}
        <span class="activity-meta">${r.org ? `<span class="tag">${esc(r.org)}</span>` : ""}<span class="tag">${esc(r.ws)}</span><time datetime="${esc(r.at)}">${esc(r.time)}</time></span>
      </a></li>`;
    return `<div class="activity">${days.map((d) => `<section class="activity-day"><h3 class="activity-date">${esc(d.label)}</h3><ul class="activity-list">${d.rows.map(row).join("")}</ul></section>`).join("")}</div>${moreFailed ? `<div class="callout is-warn">${icon("alert")}<span role="alert">${t("activityMoreFailed")}</span></div>` : ""}${more ? `<div class="form-actions activity-actions"><button class="btn" type="button">${t("activityMore")}</button></div>` : ""}`;
  }
  // 最近の更新の面の、読み込み中の骨組み。呼び出し側は pane に busy: true を渡す（面の中身の aria-busy）。
  // 文は空から始める（本番は続きと読み直しのときだけ role="status" に文を出す）
  function activityLoading() {
    return `<span class="visually-hidden" role="status"></span><div class="skeleton" aria-hidden="true"><span class="skeleton-line is-block"></span><span class="skeleton-line is-block"></span><span class="skeleton-line is-block"></span></div>`;
  }
  // 最近の更新の面の、所属する閉じていないワークスペースが無いときの空。案内はワークスペースの面に出すので、線画の無い短い1行にする
  function activityEmptyNoWorkspace() {
    const text = t("activityEmptyNoWorkspaceText").replace("{workspace}", t("workspace")).replace("{task}", t("task")).replace("{story}", t("story")).replace("{epic}", t("epic"));
    return `<div class="book"><div class="book-empty">${esc(text)}</div></div>`;
  }
  // 最近の更新の面の、読めなかったときの案内。失敗の文だけが role="alert"、「もう一度試す」と状態（role="status"）は .activity-actions に並べる。
  // 状態の領域（role="status"）は、失敗の案内の中ではボタンの横の1つだけ（本番と同じ）。
  // status は、最初の失敗では空、読み直してまた失敗したときは「まだ読み込めませんでした」
  function activityFailed({ status = "" } = {}) {
    return `<div class="callout is-warn">${icon("alert")}<span role="alert">${t("activityLoadFailed")}</span></div><div class="form-actions activity-actions"><button class="btn" type="button">${t("retry")}</button><span class="field-hint" role="status">${esc(status)}</span></div>`;
  }
  // ---- Wiki ----
  // ページの木（左の欄の nav の中身）。nodes は { id, title, children } の木、current は今開いているページの ID、
  // open は開いている枝の ID の配列（null ならすべて開く）。reorder が真なら、行ごとに「上へ」「下へ」を出す（兄弟の中の並べ替え。
  // 先頭の「上へ」と末尾の「下へ」は aria-disabled）。枝の開閉はバックログの木と同じ data-tree-toggle。
  // key は同じ画面に木を並べるときの id の接頭辞。リンクは data-wiki-page（画面が受ける）、並べ替えは data-wiki-move="<ID>:up|down"
  function wikiTree(nodes, { current = null, open = null, reorder = false, key = "wiki" } = {}) {
    const isOpen = (n) => open === null || open.includes(n.id);
    const row = (n, i, list) => {
      const kids = n.children || [];
      const cid = `${key}-c-${n.id}`;
      const opened = isOpen(n);
      const caret = kids.length
        ? `<button class="tree-caret" type="button" data-tree-toggle="${cid}" data-tree-title="${esc(n.title)}" aria-expanded="${opened}" aria-controls="${cid}" aria-label="${esc(n.title)}${opened ? "を閉じる" : "を開く"}">${icon("chevron")}</button>`
        : `<span class="wiki-slot" aria-hidden="true"></span>`;
      const move = (dir, label, off) => `<button class="btn is-quiet" type="button" data-wiki-move="${n.id}:${dir}" aria-label="${label}: ${esc(n.title)}" ${off ? 'aria-disabled="true"' : ""}>${label}</button>`;
      const moves = reorder ? `<div class="form-actions">${move("up", "上へ", i === 0)}${move("down", "下へ", i === list.length - 1)}<button class="btn is-quiet" type="button" data-wiki="move:${n.id}" aria-label="親を移す: ${esc(n.title)}">親を移す</button></div>` : "";
      const grip = reorder ? `<span class="grip" data-wiki-grip="${n.id}" draggable="true" aria-hidden="true" title="上端・下端で並べ替え、中央で子へ移します。ボタンでも移せます。">${icon("grip")}</span>` : "";
      return `<li data-wiki-node="${n.id}"${n.drop === "before" || n.drop === "after" ? ` data-drop="${n.drop}"` : ""}><div class="wiki-node" data-wiki-row="${n.id}"${n.drop === "child" ? ' data-drop="child"' : ""}>${caret}<a class="wiki-link" href="#${n.id}" data-wiki-page="${n.id}"${n.id === current ? ' aria-current="page"' : ""}>${esc(n.title)}</a>${grip}</div>${moves}${kids.length ? `<ul id="${cid}" ${opened ? "" : "hidden"}>${kids.map(row).join("")}</ul>` : ""}</li>`;
    };
    return `<ul class="wiki-tree">${nodes.map(row).join("")}</ul>`;
  }
  // ページの道筋。rootLabel は最上段（Wiki 全体）へのリンク、ancestors は { id, title } の配列（最上段から親まで）、最後に今のページの題を文字で置く。
  // 祖先が3つ以上のときは、最上段と親と今のページだけを見せ、途中は「…」のボタン（data-crumbs-more。画面が受けて、隠した行を出す）に畳む
  function wikiCrumbs(rootLabel, ancestors, currentTitle) {
    const link = (p, hidden) => `<li${hidden ? " hidden data-crumb-mid" : ""}><a href="#${p.id}" data-wiki-page="${p.id}">${esc(p.title)}</a></li>`;
    const fold = ancestors.length > 2;
    const mid = fold ? ancestors.slice(0, -1) : [];
    const shown = fold ? ancestors.slice(-1) : ancestors;
    return `<nav class="crumbs" aria-label="ページの道筋"><ol><li><a href="#" data-wiki-page="">${esc(rootLabel)}</a></li>${fold ? `<li><button class="link-btn" type="button" data-crumbs-more aria-label="途中のページ ${mid.length} 件を表示">…</button></li>${mid.map((p) => link(p, true)).join("")}` : ""}${shown.map((p) => link(p, false)).join("")}<li><span aria-current="page">${esc(currentTitle)}</span></li></ol></nav>`;
  }
  // 探した結果の1行。where は当たった場所（"title" か "body"）、path は Wiki と親の題を「/」でつないだ道筋。今開いているページには aria-current
  function wikiHit(p, path, where, current = false) {
    return `<li><a class="wiki-link" href="#${p.id}" data-wiki-page="${p.id}"${current ? ' aria-current="page"' : ""}>${esc(p.title)}<span class="props-note">${esc(path)}</span><span class="props-note">${where === "title" ? "題に一致" : "本文に一致"}</span></a></li>`;
  }
  // 押すと開く小窓（本番の Popover。components.css の .popover）。ボタンの下の右端にそろえ、モーダルにしない窓（role="dialog"）を重ねる。
  // opts: label（ボタンの読み上げの名前）、dialogLabel（小窓の名前）、icon（文字の前のアイコン）、tone（"warn" で注意の印と枠）、note（文字の後ろの短い状態の言葉）、
  // align（"start" で小窓をボタンの左端にそろえる。帯の左の絞り込み）、active（選んでいる値があることを枠と文字の色で示す）。
  // 開くと小窓へフォーカスを移し、Esc か外を押すと閉じてボタンへ戻す（外のボタンや欄を押したときは、その先に残す）
  function popover(text, body, opts = {}) {
    return `<span class="popover${opts.align === "start" ? " is-start" : ""}" data-popover><button class="btn popover-btn${opts.tone ? ` is-${opts.tone}` : ""}${opts.active ? " is-active" : ""}" type="button" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(opts.label || text)}" title="${esc(opts.label || text)}" data-popover-toggle>${opts.icon ? icon(opts.icon) : ""}<span class="popover-btn-text">${esc(text)}</span>${opts.note ? `<span class="popover-btn-note"> ${esc(opts.note)}</span>` : ""}${icon("chevron")}</button>` +
      `<div class="popover-panel" role="dialog" aria-label="${esc(opts.dialogLabel || text)}" tabindex="-1" hidden>${body}</div></span>`;
  }
  function closePopover(root, restore) {
    const panel = root.querySelector(".popover-panel"), button = root.querySelector("[data-popover-toggle]");
    if (panel.hidden) return;
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (restore) button.focus();
  }
  // 外を押したかは押し始めで決める（本番の Popover と同じ）。押した先が操作の要素ならフォーカスを任せ、地なら離した後にボタンへ戻す
  document.addEventListener("pointerdown", (event) => {
    for (const root of document.querySelectorAll("[data-popover]")) {
      if (root.contains(event.target) || root.querySelector(".popover-panel").hidden) continue;
      closePopover(root, false);
      if (event.target.closest?.('a[href], button, input, select, textarea, summary, label, [tabindex], [contenteditable="true"]')) continue;
      const button = root.querySelector("[data-popover-toggle]");
      const done = (ev) => {
        document.removeEventListener("pointerup", done);
        document.removeEventListener("pointercancel", done);
        if (ev.type === "pointerup") button.focus({ preventScroll: true });
      };
      document.addEventListener("pointerup", done);
      document.addEventListener("pointercancel", done);
    }
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-popover-toggle]");
    if (!button) return;
    const root = button.closest("[data-popover]"), panel = root.querySelector(".popover-panel");
    if (!panel.hidden) { closePopover(root, true); return; }
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    panel.focus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    const root = event.target.closest?.("[data-popover]");
    if (!root || root.querySelector(".popover-panel").hidden) return;
    event.preventDefault(); event.stopPropagation();
    closePopover(root, true);
  });
  document.addEventListener("focusout", (event) => {
    const root = event.target.closest?.("[data-popover]");
    if (root && event.relatedTarget && !root.contains(event.relatedTarget)) closePopover(root, false);
  });
  // 小窓の中の操作でダイアログを開くときは、先に小窓を閉じてボタンへフォーカスを戻す（ダイアログは開いた時点のフォーカスへ戻すので、閉じたらボタンへ戻る）
  document.addEventListener("click", (event) => {
    const item = event.target.closest?.(".popover-panel [data-dialog]");
    const root = item?.closest("[data-popover]");
    if (root) closePopover(root, true);
  }, true);

  // meta は集計の下に置く1行
  let narrowDisclosureId = 0;
  function narrowDisclosure(label, body) {
    const id = `narrow-disclosure-${++narrowDisclosureId}`;
    return `<div class="narrow-disclosure" data-open="false"><button class="btn is-sm is-quiet narrow-disclosure-toggle" type="button" aria-expanded="false" aria-controls="${id}">${icon("chevron")}<span>${esc(label)}</span></button><div class="narrow-disclosure-body" id="${id}">${body}</div></div>`;
  }
  document.addEventListener("keydown", (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key !== "ArrowLeft") return;
    const card = event.target.closest?.(".card.is-done");
    if (!card || event.target.closest?.('[role="menu"]')) return;
    event.preventDefault(); if (event.repeat) return;
    card.querySelector("[data-card-reopen]")?.click();
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest && event.target.closest(".narrow-disclosure-toggle");
    if (!button) return;
    const open = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", String(open));
    button.parentElement.dataset.open = String(open);
  });
  // eyebrow に { narrow: 名前 } を渡すと、760px 以下だけの小見出し（.page-eyebrow.is-narrow-only。本番の PageHead の narrowEyebrow）にする。
  // ワークスペースの画面のワークスペース名に使う（761px 以上は見出しの上のパンくずが同じ名前を出す）
  function pageHead(eyebrow, title, tallies = [], actions = "", meta = "", narrowSummary = "") {
    const counts = (items) => items.length ? `<dl class="tally">${items.map(([cls, ic, label, n]) => `<div class="${n ? cls : ""}"><dt>${ic ? icon(ic) : ""}${label}</dt><dd>${n}</dd></div>`).join("")}</dl>` : "";
    const compactSummary = tallies.length > 1 || meta ? narrowSummary : "";
    const metrics = compactSummary
      ? `<div class="page-head-metrics">${counts(tallies.slice(0, 1))}${narrowDisclosure(compactSummary, `${counts(tallies.slice(1))}${meta ? `<div class="page-head-meta">${meta}</div>` : ""}`)}</div>`
      : `${counts(tallies)}${meta}`;
    return `<header class="page-head${compactSummary ? " is-compact" : ""}">
      ${eyebrow?.narrow ? `<span class="page-eyebrow is-narrow-only">${eyebrow.narrow}</span>` : eyebrow ? `<span class="page-eyebrow">${eyebrow}</span>` : ""}
      <div class="page-head-row"><div class="page-title-row"><h1 class="page-title">${title}</h1></div>${actions ? `<div class="page-actions">${actions}</div>` : ""}</div>
      ${metrics}
    </header>`;
  }

  // カタログ用のスマホ見出し。実際の検索とメニューは画面見本で操作する。
  function mobilePageHead(title) {
    return `<header class="page-head"><div class="page-head-row page-title-row"><h1 class="page-title">${esc(title)}</h1><div class="mobile-page-tools" role="group" aria-label="${t("mobilePageToolsLabel")}"><button class="nav-search-toggle" type="button" aria-label="${t("navSearchLabel")}" data-toast="画面見本の検索から画面を探せます">${icon("search")}</button><button class="account-menu-button" type="button" aria-label="${esc(accountMenuLabel())}" data-toast="画面見本のアカウントからメニューを開けます">${avatarOf(D.me)}</button></div></div></header>`;
  }

  // スプリントのカード（列の中）。上に題、次に期日などの印、下の段の左に親のストーリー、右にポイントと担当（#1498）
  // order を渡したカード（完了していないカード）は tabindex="0" で選べ、移す操作を「⋯」のメニュー（.row-menu）に持つ。
  // キーボードでは、選んで Alt と ← → で隣の列、Alt と ↑ ↓ で列の中を動かす（本番の SprintBoard）。完了の列のカードは Alt と ← と「⋯」で戻す
  // ドラッグ（本番の SprintCard）: つかめるカードは draggable="true" を持ち、カード全体をつかむ（opts.grab を false にするとつかめないカード）。
  // opts.mark はドラッグの状態: { drop: "before" | "after", state: "is-dragging" | "is-dropped" }（dropAttr と同じ形。into は列に付ける）
  // ボードの絞り込み（本番の board-filter.ts）。opts.story はストーリー、opts.assignees は担当（"none" は担当なし）。
  function boardMatches(x, opts = {}) {
    const query = (opts.q || "").trim().toLowerCase();
    const parent = x.story ? D.stories[x.story] : null;
    const keys = [x.issue_key, parent?.issue_key, parent?.epic ? D.epics[parent.epic]?.issue_key : null];
    return (!opts.story || x.story === opts.story) &&
      (!opts.assignees || !opts.assignees.length || opts.assignees.includes(x.who || "none")) &&
      (!query || x.title.toLowerCase().includes(query) || (!opts.ganttRows && keys.some((key) => key?.toLowerCase() === query)));
  }
  // カードの区分（本番の sprint-board の category と同じく、親のエピック、親のストーリー、タスク自身の順に引き継ぐ）
  function boardCategoryOf(x) {
    const story = x.story ? D.stories[x.story] : null;
    if (story) return (story.epic && D.epics[story.epic]?.cat) || story.cat || null;
    return x.cat || null;
  }
  // ボードの道具の帯（本番の BoardFilterBar）。左に検索、担当のアバター、フィルターの小窓（ストーリー、エピック、担当、区分のチェック）、
  // 絞っている間は「すべてクリア」と、帯の下に条件と表示している件数を出す。右端（opts.end）はスプリントのボタン。
  // 担当のアバターは名前の順に先頭の5人と「担当なし」。押すと aria-pressed が替わる（見本は押した見た目だけを替える）
  document.addEventListener("change", (event) => {
    if (!event.target.matches("[data-board-group]")) return;
    const url = new URL(location.href);
    if (event.target.closest("#boarddrag")) url.hash = "boarddrag";
    if (event.target.value) url.searchParams.set("group", event.target.value);
    else if (event.target.closest("#boarddrag")) url.searchParams.set("group", "");
    else url.searchParams.delete("group");
    location.replace(url);
  });

  function boardToolbar(sprintId, opts = {}) {
    const ganttRows = opts.ganttRows;
    const subject = ganttRows ? "ガントチャート" : t("board");
    const all = ganttRows || tasksWhere((x) => x.sprint === sprintId);
    const shown = all.filter((x) => boardMatches(x, opts) && (!opts.hideDone || !x.doneAt)).length;
    const assignees = opts.assignees || [];
    const tally = (pairs) => {
      const map = new Map();
      for (const [id, label] of pairs) map.set(id, { id, label, count: (map.get(id)?.count || 0) + 1 });
      const list = [...map.values()];
      return [...list.filter((c) => c.id !== "none"), ...list.filter((c) => c.id === "none")];
    };
    const people = tally(all.map((x) => [x.who || "none", x.who ? user(x.who).name : "担当なし"]));
    const named = people.filter((c) => c.id !== "none").sort((a, b) => a.label.localeCompare(b.label, "ja"));
    const groups = [
      [t("issue"), "story", tally(all.map((x) => [x.story || "none", x.story ? D.stories[x.story].title : t("boardGroupNoParent")]))],
      [t("epic"), "epic", tally(all.map((x) => { const e = x.story && D.stories[x.story].epic; return [e || "none", e ? D.epics[e].title : `${t("epic")}なし`]; }))],
      [t("assignee"), "assignee", [...named, ...people.filter((c) => c.id === "none")]],
      [t("category"), "category", tally(all.map((x) => { const k = boardCategoryOf(x); return [k || "none", k ? D.categories[k].name : `${t("category")}なし`]; }))],
    ].filter(([, key]) => !ganttRows || key === "assignee" || key === "category");
    const picked = (key, id) => (key === "story" ? opts.story === id : key === "assignee" && assignees.includes(id));
    const count = (opts.story ? 1 : 0) + assignees.length;
    const panel = `<div class="filter-groups">${groups.map(([label, key, choices]) => `<fieldset class="filter-group"><legend class="popover-label">${esc(label)}</legend>${choices.map((c) =>
      `<label class="filter-option"><input type="checkbox"${picked(key, c.id) ? " checked" : ""}><span class="filter-option-text">${esc(c.label)}</span><span class="filter-option-n"><span aria-hidden="true">${c.count}</span><span class="visually-hidden">${c.count} 件</span></span></label>`).join("")}</fieldset>`).join("")}</div>`;
    const filters = popover(count ? `フィルター（${count}）` : "フィルター", panel, {
      label: count ? `フィルター（${count} 件選択中）` : "フィルター", dialogLabel: `${subject}のフィルター`, icon: "filter", align: "start", active: count > 0,
    });
    // 先頭の5人に加え、小窓で選んだ先頭の外の人も並べる（本番と同じ）
    const shownPeople = named.filter((c, i) => i < 5 || assignees.includes(c.id));
    const more = named.length - shownPeople.length;
    const avatars = shownPeople.map((c) => `<button class="avatar-filter-btn" type="button" aria-pressed="${assignees.includes(c.id)}" aria-label="${esc(c.label)}" title="${esc(c.label)}" data-avatar-filter>${avatarOf(c.id)}</button>`).join("") +
      (people.some((c) => c.id === "none") ? `<button class="avatar-filter-btn" type="button" aria-pressed="${assignees.includes("none")}" aria-label="担当なし" title="担当なし" data-avatar-filter>${avatarOf(null)}</button>` : "") +
      (more > 0 ? `<span class="avatar-filter-more" title="ほか ${more} 人はフィルターから選べます"><span aria-hidden="true">+${more}</span><span class="visually-hidden">ほか ${more} 人はフィルターから選べます</span></span>` : "");
    const hideDoneLabel = `${t("done")}を隠す`;
    const groupOptions = [
      ["", t("boardGroupNone")],
      ["assignee", t("boardGroupAssignee")],
      ...(ganttRows ? [["category", t("category")]] : [["story", t("issue")], ["epic", t("epic")]]),
    ];
    // グループは絞り込みでなく見せ方の切り替えなので、絞り込み（role="search"）の外の右端に、スプリントのボタンと並べる（本番の BoardFilterBar）
    const groupSelect = opts.group !== undefined ? `<label class="board-group">${t("boardGroup")} <select class="select" data-board-group>${groupOptions.map(([key, name]) => `<option value="${key}"${opts.group === key ? " selected" : ""}>${name}</option>`).join("")}</select></label>` : "";
    const filtering = Boolean(opts.story || assignees.length || opts.q || opts.hideDone);
    const conditions = [
      ...(opts.hideDone ? [hideDoneLabel] : []),
      ...(opts.q ? [`「${esc(opts.q)}」`] : []),
      ...(opts.story ? [`${t("issue")}: ${esc(D.stories[opts.story].title)}`] : []),
      ...(assignees.length ? [`${t("assignee")}: ${assignees.map((id) => (id === "none" ? "担当なし" : esc(user(id).name))).join("、")}`] : []),
    ];
    return `<div class="toolbar board-toolbar">
      <div class="board-filter" role="search" aria-label="${subject}の絞り込み">
        <label class="search">${icon("search")}<input type="search" placeholder="${t(ganttRows ? "titleSearchPlaceholder" : "boardSearchPlaceholder")}" aria-label="${subject}を検索" value="${esc(opts.q || "")}"></label>
        <div class="avatar-filter" role="group" aria-label="${t("assignee")}で絞り込む">${avatars}</div>
        ${filters}
        ${ganttRows ? `<label class="filter-option"><input type="checkbox" data-gantt-hide-done${opts.hideDone ? " checked" : ""}><span>${hideDoneLabel}</span></label>` : ""}
        ${filtering ? `<button class="btn is-sm is-quiet" type="button" ${ganttRows ? "data-gantt-clear" : "data-story-clear"}>${icon("x")}すべてクリア</button>` : ""}
      </div>
      ${groupSelect || !ganttRows ? `<div class="toolbar-end">${groupSelect}${ganttRows ? "" : opts.end || ""}</div>` : ""}
      ${filtering ? `<p class="toolbar-note board-filter-summary">${conditions.map((c) => `<b>${c}</b>`).join("")}${ganttRows
        ? `<span>${all.length} 行中 ${shown} 行を表示</span>`
        : `<span>${all.length} 件中 ${shown} 件を表示</span><span>${storyFilterText("sprintStoryTotalsNote")}</span>`}</p>` : ""}
    </div>`;
  }
  function storyFilterText(key, title = "") {
    return t(key).replaceAll("{story}", t("issue")).replaceAll("{points}", t("points")).replaceAll("{sprint}", t("sprint")).replaceAll("{title}", () => title);
  }
  // カードの題の横の鉛筆（本番の SprintCard）。押すと題がその場で入力欄に替わり、Enter で保存、Esc で元に戻す。
  // 完了したカードと取り込んだタスクは押せず、理由を読み上げと title で読める
  function cardEdit(x, titleId) {
    const label = t("cardTitleEditLabel").replace("{title}", () => x.title);
    const locked = x.doneAt ? t("cardTitleDone").replace("{task}", t("task")).replace("{done}", t("done")) : x.src ? t("cardTitleImported").replace("{task}", t("task")) : null;
    return `<button class="icon-btn card-edit-btn" type="button" data-card-edit="${x.id}" aria-label="${esc(label)}" title="${esc(locked || label)}"${locked ? ` aria-disabled="true" aria-describedby="${titleId}-locked"` : ""}>${icon("pen")}</button>` +
      (locked ? `<span class="visually-hidden" id="${titleId}-locked">${locked}</span>` : "");
  }
  // カードの「⋯」の「列を変更」「親を変更」「リンクをコピー」の文（本番の SprintCard。#1500）
  function cardText(key, title = "") {
    return t(key).replaceAll("{column}", t("column")).replaceAll("{task}", t("task")).replaceAll("{done}", t("done")).replaceAll("{title}", () => title);
  }
  function cardLinkItem(x) {
    return { attr: `data-toast="${esc(cardText("cardLinkCopied", x.title))}"`, label: cardText("cardLinkCopy"), icon: "link" };
  }
  function card(x, order, opts = {}) {
    const mark = opts.mark || {};
    const selectable = Boolean(order || x.doneAt);
    const blocked = Boolean(x.doneAt && x.story && D.stories[x.story]?.doneAt);
    const grab = opts.grab !== false;
    // 同じ画面に同じ盤を並べる（カタログ）ときの id の重なりを避ける接頭辞
    const k = opts.key ? `${opts.key}-` : "";
    const story = x.story ? D.stories[x.story] : null;
    const parent = story?.title;
    const parentLabel = story?.issue_key ? `${story.issue_key} ${parent}` : parent;
    const parentTypeId = `card-${k}${x.id}-parent-type`;
    const storyState = opts.highlightStory ? (x.story === opts.highlightStory ? " is-story-highlighted" : " is-story-dimmed") : "";
    // 選べるカードは、題を名前に、ポイントと担当の要約と見えない動かし方の説明（#board-key-hint）を説明に読む
    const who = x.who ? user(x.who).name : null;
    const summary = `${x.pts == null ? "未見積もり" : `${t("points")} ${x.pts}`}、${who ? `${t("assignee")}は${esc(who)}` : `${t("assignee")}なし`}${blocked ? `、${t("done")}を戻せません` : ""}`;
    return `<article data-story-id="${esc(x.story || "")}" class="card ${x.doneAt ? "is-done" : ""}${storyState}${blocked ? " is-reopen-blocked" : ""}${mark.state ? ` ${mark.state}` : ""}"${grab ? ` draggable="true"` : ""}${dropAttr(mark)}${selectable ? ` tabindex="0" aria-labelledby="card-${k}${x.id}-title" aria-describedby="card-${k}${x.id}-summary board-key-hint"` : ""}>
      ${selectable ? `<span class="visually-hidden" id="card-${k}${x.id}-summary">${t("task")}、${summary}</span>` : ""}
      <div class="card-title-row">${issueTypeIcon("subtask")}${x.issue_key ? issueKey(x) : ""}<a class="card-title" id="card-${k}${x.id}-title" href="#" data-task="${x.id}" draggable="false">${titleOf(x)}</a>${selectable ? cardEdit(x, `card-${k}${x.id}-title`) : ""}</div>
      <div class="card-meta">${repoTag(x)}${sourceKey(x)}${taskFlags(x)}${taskDue(x)}</div>
      <div class="card-foot">${parent ? `<button class="card-parent is-action${story.issue_key ? " is-wrapping" : ""}" type="button" aria-label="${esc(storyFilterText("sprintStoryFilterLabel", parentLabel))}" title="${esc(parent)}" data-story-filter="${esc(x.story)}" aria-describedby="${parentTypeId}"><span id="${parentTypeId}">${issueTypeIcon(storyIconType(story))}</span>${story.issue_key ? issueKey(story) : ""} ${esc(parent)}</button>` : ""}<span class="card-end">${selectable ? attrChip(x, "pts") + attrChip(x, "who", { search: true }) : pts(x.pts) + avatarOf(x.who)}${order ? rowMenu(x.title, [
        { attr: `data-sun="${x.id}"`, label: x.todayOn === D.today ? "今日やるを外す" : "今日やる", icon: "sun" },
        { attr: `data-dialog="cardColumn" data-card-id="${x.id}"`, label: cardText("cardColumnChange"), icon: "columns" },
        ...orderItems(order),
        { attr: `data-dialog="cardParent" data-card-id="${x.id}"`, label: cardText("cardParentChange"), icon: "swap" },
        cardLinkItem(x),
        { attr: `data-task-delete="${x.id}"`, label: `この${t("task")}を削除する`, icon: "trash", danger: true },
      ], x.id) : x.doneAt ? rowMenu(x.title, [
        { attr: `data-card-reopen="${x.id}"`, label: `前の${t("column")}へ（${t("done")}を戻す）`, icon: "left" },
        { label: cardText("cardColumnChange"), icon: "columns", reason: cardText("cardColumnDone") + (blocked ? "" : cardText("cardReopenFirst")) },
        { label: cardText("cardParentChange"), icon: "swap", reason: cardText("cardParentDone") + (blocked ? "" : cardText("cardReopenFirst")) },
        cardLinkItem(x),
      ], x.id) : ""}${doneControl(x, { card: true })}</span></div>
    </article>`;
  }
  // opts.key: カードの id の接頭辞、opts.cardMarks: (x, i, c) => card のドラッグの状態、opts.columnMarks: (c) => 列の囲み（{ drop: "into" }）、opts.grab: (x) => つかめるか（既定は完了カードを含むすべて）
  // 横スクロール枠の見える幅を帯の見出しへ渡す。枠内の position: fixed の小窓は画面の座標で置く。
  function sizeBoardLaneLabels() {
    for (const wrap of document.querySelectorAll(".board-wrap:has(.board-lane)")) {
      wrap.style.setProperty("--board-visible-width", `${wrap.clientWidth}px`);
    }
  }
  window.addEventListener("resize", sizeBoardLaneLabels);

  const boardCollapsed = new Map();
  const boardLaneCollapsed = new Set();
  function board(sprintId, opts = {}) {
    const all = tasksWhere((x) => x.sprint === sprintId);
    const list = all.filter((x) => boardMatches(x, opts));
    const open = D.columns.filter((c) => !c.done);
    const row = (tasks, part, lane) => D.columns.map((c) => {
      if (part === "draft" && c.done) return "<div></div>";
      const name = c.done ? t("done") : (opts.columnName ? opts.columnName(c) : c.name);
      const inColumn = (x) => (c.done ? x.doneAt : !x.doneAt && x.col === c.id);
      const items = tasks.filter(inColumn);
      const hidden = part === "all" ? all.filter(inColumn).length - items.length : 0;
      const collapseKey = `${opts.key || sprintId}-${c.id}`;
      const collapsed = boardCollapsed.has(collapseKey) ? boardCollapsed.get(collapseKey) : Boolean(opts.collapsed && opts.collapsed(c));
      const at = open.indexOf(c);
      // 最後の完了でない列の「次の列へ」は、完了の列へ移す代わりに完了にする（本番は task-complete を呼ぶ）ので、押せる
      const orderOf = (i) => ({ first: i === 0, last: i === items.length - 1, across: { first: at === 0, last: false } });
      if (part === "draft" && (!opts.draft || collapsed)) return "<div></div>";
      const columnHead = () => {
        // 列の見出し（本番の BoardColumnHead）。lead（リーダーで書き込める）の完了でない列は、名前を押すと入力欄に替わり（data-column-rename）、
        // 「⋯」から名前の変更、上限、左右への移動を選べる。上限があれば札を「件数 / 上限」にし、超えたら警告の色（.is-over）とアイコンにする
        const lead = opts.lead && !c.done;
        const limit = c.done ? null : (c.limit ?? null);
        // 上限と比べるのは、ストーリーで絞っていても列の全件（本番の total）
        const total = all.filter(inColumn).length;
        const over = limit !== null && total > limit;
        const countText = limit === null ? `${items.length} 件` : over ? `${total} 件。上限の ${limit} 件を超えています` : `${total} 件（上限 ${limit} 件）`;
        const colCount = `<span class="board-col-n${over ? " is-over" : ""}" aria-hidden="true">${over ? icon("alert") : ""}${limit === null ? items.length : `${total} / ${limit}`}</span><span class="visually-hidden">${countText}</span>`;
        const colName = lead
          ? `<button class="board-col-name is-action" type="button" data-column-rename aria-label="${t("column")}の名前を変更: ${esc(name)}">${esc(name)}</button>`
          : `<span class="board-col-name">${esc(name)}</span>`;
        const colMenu = lead ? rowMenu(`${t("column")}「${name}」`, [
          { attr: "data-column-rename-menu", label: "名前を変更", icon: "pen" },
          { attr: `data-dialog="columnLimit" data-column="${c.id}"`, label: "上限を決める", icon: "gear" },
          { attr: at === 0 ? "" : `data-toast="「${esc(name)}」を左から ${at} 番目へ移しました"`, label: "左へ移動", icon: "left", disabled: at === 0 },
          { attr: at === open.length - 1 ? "" : `data-toast="「${esc(name)}」を左から ${at + 2} 番目へ移しました"`, label: "右へ移動", icon: "right", disabled: at === open.length - 1 },
        ]) : "";
        return `<div class="board-col-head"><button class="board-col-toggle" type="button" aria-label="${esc(name)}の開閉" aria-expanded="${!collapsed}" data-column-collapse="${esc(collapseKey)}">${icon("chevron")}</button>${c.done ? icon("check") : ""}${colName}${colCount}<span class="board-col-pts">${sumPts(items)} pt</span>${colMenu}</div>`;
      };
      const mark = opts.columnMarks?.(c, lane);
      const tag = part === "draft" ? "div" : "section";
      return `<${tag} class="board-col ${c.done ? "is-done" : ""} ${collapsed ? "is-collapsed" : ""}"${dropAttr(mark)}${part === "lane" ? ' role="group"' : ""}${part === "draft" ? "" : ` aria-label="${esc(name)}"`}>
        ${mark?.drop === "blocked" ? `<span class="board-drop-blocked">${icon("x")}${t("boardGroupDropBlocked")}</span>` : ""}
        ${part === "all" || part === "head" ? columnHead() : ""}
        ${collapsed || part === "draft" ? "" : `${c.done && part !== "lane" && D.definitionOfDone.length ? `<details class="dod"><summary>${t("dod")}</summary>${dodDoc()}</details>` : ""}
        ${part === "head" ? "" : items.map((x, i) => card(x, c.done ? undefined : orderOf(i), { mark: opts.cardMarks && opts.cardMarks(x, i, c), grab: opts.grab ? opts.grab(x) : true, key: opts.key, highlightStory: opts.highlightStory } )).join("") || (part === "lane" ? "" : `<p class="board-empty">${hidden > 0 ? `絞り込みで ${hidden} 件を隠しています` : "なし"}</p>`)}
        `}
        ${!collapsed && opts.draft && !c.done && (part === "all" || part === "draft") ? `<div class="board-col-draft">${draftRow("col", c.id, `${t("task")}を足す: ${c.name}`, `${t("task")}を足す`)}${draftAttrs(c.id, c.name)}${opts.story ? `<p class="action-note">${storyFilterText("sprintStoryCreateUnder")}</p>` : ""}</div>` : ""}
      </${tag}>`;
    }).join("");
    const lanes = new Map();
    if (opts.group) {
      for (const task of list) {
        const id = (opts.group === "assignee" ? task.who : opts.group === "story" ? task.story : D.stories[task.story]?.epic) || "";
        if (!lanes.has(id)) lanes.set(id, []);
        lanes.get(id).push(task);
      }
    }
    const nameOf = (id) => opts.group === "assignee" ? (id ? user(id).name : t("unassigned"))
      : opts.group === "story" ? (id ? D.stories[id].title : t("boardGroupNoParent"))
      : (id ? D.epics[id].title : t("filterNoEpic").replace("{epic}", t("epic")));
    const ordered = [...lanes].sort(([a], [b]) => !a ? 1 : !b ? -1 : opts.group === "assignee" ? nameOf(a).localeCompare(nameOf(b), "ja") : 0);
    const grouped = () => row(list, "head") + ordered.map(([id, tasks]) => {
      const key = `board-lane-${opts.key || sprintId}-${opts.group}-${id || "none"}`;
      const open = !boardLaneCollapsed.has(key);
      const parent = opts.group === "story" ? D.stories[id] : opts.group === "epic" ? D.epics[id] : null;
      return `<section class="board-lane" role="group" aria-label="${esc(nameOf(id))}">
          <h2 class="board-lane-head"><button class="board-lane-toggle" type="button" aria-expanded="${open}" aria-controls="${esc(key)}" data-board-lane-toggle><span class="board-lane-label">${icon("chevron")}${id && opts.group !== "assignee" ? issueTypeIcon(opts.group === "epic" ? "epic" : storyIconType(D.stories[id])) : ""}${parent?.issue_key ? issueKey(parent) : ""}<span class="board-lane-name">${esc(nameOf(id))}</span><span class="board-col-n">${t("boardGroupCount").replace("{count}", tasks.length)}</span></span></button></h2>
          <div class="board-lane-columns" id="${esc(key)}"${open ? "" : " hidden"}>${row(tasks, "lane", id)}</div>
        </section>`;
    }).join("") + row([], "draft");
    if (opts.group) requestAnimationFrame(sizeBoardLaneLabels);
    return `<div class="story-board" data-board-story="${esc(opts.story || "")}" data-board-sprint="${sprintId}" data-board-key="${opts.key || ""}" data-board-draft="${!!opts.draft}" data-board-lead="${!!opts.lead}" data-board-group="${esc(opts.group || "")}" data-board-q="${esc(opts.q || "")}" data-board-assignees="${esc((opts.assignees || []).join(","))}"><div class="board-wrap"><div class="board" style="--board-cols:${D.columns.length}">${opts.group ? grouped() : row(list, "all")}</div></div></div>`;
  }

  document.addEventListener("click", (event) => {
    const toggle = event.target.closest?.("[data-board-lane-toggle]");
    if (!toggle) return;
    const open = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!open));
    const key = toggle.getAttribute("aria-controls");
    const columns = document.getElementById(key);
    if (columns) columns.hidden = open;
    if (open) boardLaneCollapsed.add(key);
    else boardLaneCollapsed.delete(key);
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest && event.target.closest("[data-column-collapse]");
    if (!button) return;
    const key = button.dataset.columnCollapse;
    boardCollapsed.set(key, button.getAttribute("aria-expanded") === "true");
    const root = button.closest(".story-board");
    if (root?.dataset.boardGroup || root?.dataset.boardStory) root.outerHTML = board(root.dataset.boardSprint, {
      key: root.dataset.boardKey, story: root.dataset.boardStory, draft: root.dataset.boardDraft === "true", lead: root.dataset.boardLead === "true",
      group: root.dataset.boardGroup, q: root.dataset.boardQ, assignees: root.dataset.boardAssignees.split(",").filter(Boolean),
    });
    else redrawAll();
    [...document.querySelectorAll("[data-column-collapse]")].find((item) => item.dataset.columnCollapse === key)?.focus();
  });

  // ストーリーの完了の操作（本番の TreeStory）。完了したストーリーは完了の印と「取り消す」。完了していなければ、行の「⋯」の
  // 「完了にする」（storyCompleteItem）で、右端には押せない理由（親のエピックが完了している、配下の「残り N 件」）だけを添える
  // 親のエピックが完了していれば（blocked）、完了と取り消しは押せない aria-disabled にして、理由を横に出す。
  function storyDoneControl(key, st, remaining, blocked) {
    if (st.doneAt) {
      const reason = blocked ? `<span class="tree-note" id="tree-${key}-blocked">${t("done")}した${t("epic")}の下の${t("story")}は取り消せません</span>` : "";
      return `<span class="hanko" role="img" aria-label="${esc(st.title)}: ${t("done")}">${icon("check")}</span>
        ${reason}<button class="btn is-sm is-quiet" type="button" aria-label="${t("done")}を取り消す: ${esc(st.title)}"${blocked ? ` aria-disabled="true" aria-describedby="tree-${key}-blocked"` : ` data-toast="${t("story")}の${t("done")}を取り消しました"`}>取り消す</button>`;
    }
    if (blocked) return `<span class="tree-note" id="tree-${key}-blocked">${t("done")}した${t("epic")}の下の${t("story")}は${t("done")}にできません</span>`;
    return remaining ? `<span class="tree-note" id="tree-${key}-remaining">残り ${remaining} 件の${t("task")}</span>` : "";
  }
  // 行の「⋯」の「完了にする」。押せないあいだは aria-disabled の項目にし、理由を添える（押すと理由をトーストで知らせる）
  function storyCompleteItem(remaining, blocked) {
    const reason = blocked
      ? `${t("done")}した${t("epic")}の下の${t("story")}は${t("done")}にできません`
      : remaining ? `未完了の${t("task")}が残っているあいだは${t("done")}にできません` : "";
    return reason
      ? { label: t("complete"), icon: "check", reason }
      : { attr: `data-toast="${t("story")}を${t("done")}にしました"`, label: t("complete"), icon: "check" };
  }

  // 完了の折りたたみ（本番の CompletedTasks）。閉じているときは「完了 N 件を折りたたんでいます」の開閉のボタン（chevron は開くと回る）、
  // 開くと完了した行を新しい順に並べる。行は題（引き出しを開くボタン）、完了した日（<time> の日付は等幅）、ポイント、担当。
  // 完了した行は、つまみも完了の丸も持たない。実画面は開くと API から20件ずつ読む。
  // opts.root は親のないタスク、opts.title はストーリーの配下のときの題（開閉のボタンの読み上げの名前に添える）。
  // opts.open で開いた状態、opts.status で読み込み中（loading）、失敗（failed）、空（empty）、続きがある（more）の見本を描く。
  // opts.tail は木のドラッグの落とし先の印（dropAttr）。開閉のボタンが配下の末尾の落とし先を兼ねる
  function doneDate(v) {
    const iso = /^\d{4}-\d{2}-\d{2}/.exec(String(v));
    if (iso) return iso[0];
    const md = /^(\d+)\/(\d+)/.exec(String(v));
    return md ? `${D.today.slice(0, 4)}-${md[1].padStart(2, "0")}-${md[2].padStart(2, "0")}` : String(v);
  }
  function completedTasks(key, list, opts = {}) {
    const id = `completed-${key}`;
    const open = Boolean(opts.open);
    const prefix = opts.root ? "親のない" : "";
    const closed = `${prefix}${t("done")} ${list.length} 件を折りたたんでいます`;
    const opened = `${prefix}${t("done")} ${list.length} 件を閉じる`;
    const named = (label) => (opts.title ? `${label}（${opts.title}）` : "");
    const groupName = opts.root ? `親のない${t("done")}した${t("task")}` : `${opts.title}の${t("done")}した${t("task")}`;
    const rows = list.slice().sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)) || b.id.localeCompare(a.id)).map((x) => `<div class="entry">
        <span aria-hidden="true"></span>
        <div class="entry-main"><span class="issue-type-title">${issueTypeIcon("subtask")}${x.issue_key ? issueKey(x) : ""}<button class="entry-title" type="button" data-task="${esc(x.id)}">${esc(x.title)}</button></span>
          <span class="entry-meta"><time datetime="${doneDate(x.doneAt)}">${t("done")}した日 <span class="mono">${doneDate(x.doneAt)}</span></time></span></div>
        <div class="entry-end">${pts(x.pts)}${avatarOf(x.who)}</div></div>`).join("");
    const status = {
      loading: `<p class="completed-status" role="status">読み込んでいます</p>`,
      failed: `<p class="completed-status" role="status"></p><div class="completed-status"><p role="alert">読み込めませんでした</p><button class="btn is-sm" type="button">もう一度試す</button></div>`,
      empty: `<p class="completed-status" role="status"></p><p class="completed-status">${t("done")}した${t("task")}はありません</p>`,
      more: `<p class="completed-status" role="status"></p><div class="completed-status"><button class="btn is-sm" type="button">さらに見る</button></div>`,
    }[opts.status] || `<p class="completed-status" role="status"></p>`;
    return `<button class="tree-folded${opts.root || opts.inDrawer ? " is-root" : ""}" type="button" aria-expanded="${open}" aria-controls="${id}"${opts.title ? ` aria-label="${esc(named(open ? opened : closed))}"` : ""} data-completed-toggle="${id}" data-closed="${esc(closed)}" data-opened="${esc(opened)}" data-title="${esc(opts.title || "")}"${dropAttr(opts.tail || {})}>${icon("chevron")}<span>${esc(open ? opened : closed)}</span></button>
      <div id="${id}" class="completed-list" role="group" aria-label="${esc(groupName)}"${open ? "" : " hidden"}>${rows}${status}</div>`;
  }
  // バックログの木。opts.order を渡すと、ストーリーの行に「上へ」「下へ」（order.parent が真で opts.blocked が偽なら「親を移す」も）を、
  // 配下のタスクの行に並べ替えと「親を移す」を出す。opts.doneAt で、完了したストーリーとして描ける（カタログの見本）。
  // opts.blocked は親のエピックが完了している、opts.key は同じストーリーを2回描くときの id の区別
  function treeStory(sid, solo, opts = {}) {
    const key = opts.key || sid;
    const st = opts.doneAt ? { ...D.stories[sid], doneAt: opts.doneAt } : D.stories[sid];
    const issueType = st.issueType || "story";
    const list = tasksWhere((x) => x.story === sid);
    const open = opts.doneAt ? [] : list.filter((x) => !x.doneAt);
    const done = list.length - open.length;
    const pts = storyPts(sid);
    const p = opts.doneAt ? { done: pts.all, all: pts.all } : pts;
    const mark = opts.mark || {};
    const tail = opts.tailMark || {};
    // 前後の線は配下を含めた塊（.tree-group）に、囲みは行に付ける
    const into = mark.drop === "into";
    // 題はリンク（a.tree-link。?story=<ID>）で、押すとタスクと同じ引き出しをストーリーの形で開く（本番の TreeStory と StoryDrawer）。
    // 行の「⋯」は並べ替えと親を移すと種類を変えると「完了にする」で、削除は引き出しの帯の「⋯」にある
    const menuItems = [
      ...(opts.order ? [...orderItems({ ...opts.order, parent: opts.order.parent && !opts.blocked }), convertItem("story", sid)] : []),
      ...(st.doneAt ? [] : [storyCompleteItem(open.length, Boolean(opts.blocked))]),
    ];
    const storyMenu = menuItems.length ? rowMenu(st.title, menuItems) : "";
    return `<div data-sample-issue-type="${issueType}" class="tree-group${mark.state === "is-dragging" ? " is-dragging" : ""}"${into ? "" : dropAttr(mark)}>
      <div class="tree-row is-story ${solo ? "is-root" : ""}${opts.order ? " has-grip" : ""}${mark.state === "is-dropped" ? " is-dropped" : ""}"${into ? dropAttr(mark) : ""}>
        ${opts.order ? gripCell(false) : ""}
        ${treeCaret(`tree-${key}`, st.title)}
        ${issueTypeIcon(storyIconType(st))}
        <span class="tree-title">${st.issue_key ? issueKey(st) : ""}<a class="tree-link" href="?story=${encodeURIComponent(sid)}" data-story="${sid}">${esc(st.title)}</a><span class="tree-meta">${solo && st.cat ? ` ${categoryTag(st.cat)}` : ""} ${dueChip(st.due)}
          <span class="tree-end">
            <span class="tree-ratio" title="完了 / 全体">${t("done")} ${p.done} / ${p.all} pt</span>
            ${storyDoneControl(key, st, open.length, Boolean(opts.blocked))}
            ${storyMenu}
          </span></span>
        </span>
      </div>
      <div class="tree-children" id="tree-${key}">${open.map((x, i) => entry(x, { showParent: false, showAssignee: true, showSprint: true,
        mark: opts.entryMarks ? opts.entryMarks(x, i) : undefined,
        order: opts.order ? { first: i === 0, last: i === open.length - 1, parent: true } : undefined })).join("")}
        ${done ? completedTasks(key, list.filter(x => x.doneAt), { title: st.title, tail }) : ""}${!list.length ? `<p class="tree-folded"${dropAttr(tail)}>${t("task")}はまだありません</p>` : ""}</div>
    </div>`;
  }
  // 木の行の開閉。行（div）の中の caret のボタンだけが開閉を受け持つ。題は詳細を開く
  function treeCaret(bodyId, title) {
    return `<button class="tree-caret" type="button" aria-expanded="true" aria-controls="${bodyId}" aria-label="${esc(title)}を閉じる" data-tree-toggle="${bodyId}" data-tree-title="${esc(title)}">${icon("chevron")}</button>`;
  }
  // エピックの行（本番の TreeEpic）。題はエピックのダイアログを開くボタン。opts.order を渡すと、エピックの行の先頭につまみを、
  // 配下のストーリーの行に並べ替えと「親を移す」を出す。opts.order が { first, last } なら、エピックの行の右端にも「上へ」「下へ」を出す
  // （エピックは親を持たないので「親を移す」は無い）。opts.mark はドラッグの印で、前後の線（before / after）は配下を含めた塊
  // （.tree-group。エピックの段の字下げ）に、囲み（into。ストーリーを運ぶとき）は行に付ける。
  // エピックの画面へのリンクは、エピックの画面の Issue（#65）で足す。
  // 区分の印はエピックに振ったものを出す（配下の行では繰り返さない。本番と同じ）。
  // カタログの見本用に、opts.cleared（クリア済み。配下は完了したストーリー）、opts.empty（配下なし）、
  // opts.key（同じエピックを2回描くときの id の区別）を受ける。完了したエピックは、期日に色を付けず、配下の取り消しを押せなくし、「親を移す」を隠す
  function treeEpic(eid, opts = {}) {
    const key = opts.key || eid;
    const e = D.epics[eid];
    // 見本の状態に合わせた合計。配下なしは 0、クリア済みは配下がすべて完了
    const pts = opts.empty ? { done: 0, all: 0 } : epicPts(eid);
    const p = opts.cleared ? { done: pts.all, all: pts.all } : pts;
    const stories = opts.empty ? [] : Object.keys(D.stories).filter((s) => D.stories[s].epic === eid);
    const finished = Boolean(opts.cleared);
    const state = opts.cleared ? `<span class="chip is-done">${icon("check")}${t("done")}</span>` : "";
    const mark = opts.mark || {};
    const into = mark.drop === "into";
    const epicOrder = opts.order && typeof opts.order === "object" ? opts.order : null;
    return `<div data-sample-epic class="tree-group${mark.state === "is-dragging" ? " is-dragging" : ""}"${into ? "" : dropAttr(mark)}>
      <div class="tree-row is-epic${opts.order ? " has-grip" : ""}${mark.state === "is-dropped" ? " is-dropped" : ""}"${into ? dropAttr(mark) : ""}>
        ${opts.order ? gripCell(false) : ""}${treeCaret(`tree-${key}`, e.title)}
        ${issueTypeIcon("epic")}
        <span class="tree-title">${e.issue_key ? issueKey(e) : ""}<a class="tree-link" href="?epic_id=${encodeURIComponent(eid)}" data-epic-id="${eid}">${esc(e.title)}</a><span class="tree-meta"> ${categoryTag(e.cat)} ${state} ${dueChip(e.due, { done: finished })}
          <span class="tree-end"><span class="tree-ratio" title="完了 / 全体">${t("done")} ${p.done} / ${p.all} pt</span>${epicOrder ? rowMenu(e.title, [...orderItems({ first: epicOrder.first, last: epicOrder.last }), convertItem("epic", eid)]) : ""}</span></span>
        </span>
      </div>
      <div class="tree-children" id="tree-${key}">${stories.map((s, i) => treeStory(s, false, {
        key: `${key}-${s}`,
        ...(opts.cleared ? { doneAt: "2026-10-22" } : {}),
        blocked: finished,
        ...(opts.storyOpts ? opts.storyOpts(s, i) : {}),
        ...(opts.order ? { order: { first: i === 0, last: i === stories.length - 1, parent: true } } : {}) })).join("")}
        ${stories.length ? "" : `<p class="tree-folded"${dropAttr(opts.tailMark || {})}>${t("story")}はまだありません</p>`}${opts.draft && !finished ? draftRow("new-story", eid, `${t("story")}を足す: ${e.title}`, undefined,
          `<select class="select" data-epic-issue-type data-epic-title="${esc(e.title)}" aria-label="${esc(t("issueTypeUnder").replace("{title}", e.title))}">
            ${["story", "bug", "issueTask"].map((type) => `<option value="${type}">${t(type)}</option>`).join("")}</select>`, "story") : ""}</div>
    </div>`;
  }

  // ---- ガントチャート（gantt.html、カタログの「ガントチャート」）----
  const DAY_MS = 86400000;
  const dayIndex = (s) => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY_MS);
  const dayDate = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
  const GANTT_WEEKDAY = ["日", "月", "火", "水", "木", "金", "土"];
  const GANTT_SCALES = [["day", "日"], ["week", "週"], ["month", "月"]];

  // 行ごとの描き方を決める。両端がそろえばバー、片方だけなら印、どちらも無ければ描かない。
  // 端は、行の日付、入っているスプリント、配下の行の順で補う（補った端は startFilled / endFilled）
  function ganttResolve(g) {
    const today = g.today ?? D.today;
    const byId = new Map(g.rows.map((r) => [r.id, r]));
    const memo = new Map();
    const kids = (id) => g.rows.filter((r) => r.parent === id);
    function resolve(row) {
      if (memo.has(row.id)) return memo.get(row.id);
      const sprint = row.sprint ? D.sprints[row.sprint] : null;
      let start = row.start || (sprint && sprint.start) || null;
      let end = row.end || (sprint && sprint.end) || null;
      let startFilled = !row.start && Boolean(sprint && sprint.start), endFilled = !row.end && Boolean(sprint && sprint.end);
      if (!start || !end) {
        const sub = kids(row.id).map(resolve);
        const starts = sub.map((x) => x.start).filter(Boolean).sort(), ends = sub.map((x) => x.end).filter(Boolean).sort();
        if (!start && starts.length) { start = starts[0]; startFilled = true; }
        if (!end && ends.length) { end = ends[ends.length - 1]; endFilled = true; }
      }
      const out = { start, end, startFilled, endFilled };
      memo.set(row.id, out);
      return out;
    }
    return g.rows.map((row) => {
      const ref = row.kind === "epic" ? D.epics[row.id] : row.kind === "story" ? D.stories[row.id] : (task(row.id) || row);
      // エピックとストーリーの完了は、配下のタスクがすべて完了していること（点数の空のタスクも数える）。ストーリーは自身の完了日も見る
      const under = row.kind === "epic" ? tasksWhere((x) => x.story && D.stories[x.story].epic === row.id) : row.kind === "story" ? tasksWhere((x) => x.story === row.id) : null;
      const done = under ? Boolean(row.kind === "story" && ref.doneAt) || (under.length > 0 && under.every((x) => x.doneAt)) : Boolean(ref.doneAt);
      const span = resolve(row);
      const depth = (function d(r) { return r.parent ? 1 + d(byId.get(r.parent)) : 0; })(row);
      // 期日切れは、実際の期日（補っていない終了日）を過ぎた未完了だけ。スプリントなどから補った終了日では言わない
      const overdue = !done && !span.endFilled && Boolean(span.end) && span.end < today;
      return { row, ref, done, overdue, depth, hasKids: kids(row.id).length > 0, ...span };
    });
  }
  // 開き先の属性。タスクの実物だけ data-task、ストーリーは data-story、エピックは data-epic-id。実物のない行は押しても開かない
  function ganttOpenAttr(row) {
    if (row.kind === "epic") return ` data-epic-id="${row.id}"`;
    if (row.kind === "story") return ` data-story="${row.id}"`;
    return task(row.id) ? ` data-task="${row.id}"` : "";
  }
  // 実物のない行は href を付けず、押してもページの先頭へ飛ばさない
  const ganttHref = (row) => (ganttOpenAttr(row) ? `href="#"${ganttOpenAttr(row)}` : "");
  function ganttAncestorsCollapsed(row, byId, collapsed) {
    for (let p = row.parent && byId.get(row.parent); p; p = p.parent && byId.get(p.parent)) if (collapsed.has(p.id)) return true;
    return false;
  }
  function ganttRowState(item) {
    const { row, ref, done, overdue } = item;
    if (overdue) return `<span class="chip is-danger">${icon("alert")}${t("due")}切れ</span>`;
    if (row.kind === "task") return done ? `<span class="chip is-done">${icon("check")}${t("done")}</span>` : `<span>${esc(colName(ref) || "未着手")}</span>`;
    const p = row.kind === "epic" ? epicPts(row.id) : storyPts(row.id);
    return `<span class="mono">${p.done} / ${p.all} pt</span>`;
  }
  function ganttBar(item, g, opts = {}) {
    const { row, ref, start, end, startFilled, endFilled, done } = item;
    const origin = dayIndex(g.start);
    const overdue = item.overdue;
    const reversed = start > end;
    const [first, last] = reversed ? [end, start] : [start, end];
    const from = dayIndex(first) - origin, span = dayIndex(last) - dayIndex(first) + 1;
    const state = done ? t("done") : overdue ? `${t("due")}切れ` : "";
    const period = `${md(first)}〜${md(last)}`;
    const notes = [startFilled ? "開始日を補った" : "", endFilled ? "終了日を補った" : ""].filter(Boolean).join("、");
    // 名前は見える文字（状態と期間）から始め、題を続ける（見える文字を名前に含める。WCAG 2.5.3）
    const label = `${state ? `${state} ` : ""}${period}、${ref.title}${notes ? `（${notes}）` : ""}`;
    const editable = opts.editable && !opts.readOnly && !done && opts.state !== "is-saving";
    const connect = opts.dependencies && row.kind === "task";
    const cls = ["gantt-bar", connect && "has-connect", `is-${row.kind}`, opts.weekly && span === 1 && "is-single-day", done && "is-done", overdue && "is-overdue", (reversed ? endFilled : startFilled) && "is-start-filled", (reversed ? startFilled : endFilled) && "is-end-filled", editable && "is-editable", editable && reversed && "is-resize-only", opts.state].filter(Boolean).join(" ");
    const lead = done ? icon("check") : overdue ? icon("alert") : "";
    const outside = opts.weekly && span < 5;
    const before = dayIndex(g.end) - dayIndex(last) < 5;
    const shortLabel = outside ? `<span class="gantt-short-label${before ? " is-before" : ""}" aria-hidden="true" style="--from:${from};--span:${span}">${period}</span>` : "";
    const tipText = opts.state === "is-dragging" ? `開始日 ${start} ／ 期日 ${end}` : opts.state === "is-saving" ? t("ganttDatesSaving") : "";
    const tip = tipText ? `<span class="gantt-tip gantt-drag-tip is-example" style="--from:${from};--span:${span}">${esc(tipText)}</span>` : "";
    const title = editable && reversed ? `${label}。 ${t("ganttDragReversed")}` : label;
    const handles = editable ? `<i class="gantt-bar-edge" data-gantt-edge="start" title="${t("ganttDragStart")}"></i><i class="gantt-bar-edge" data-gantt-edge="end" title="${t("ganttDragEnd")}"></i>` : "";
    const connector = connect ? `<i class="gantt-dependency-grip" title="${t("ganttDependencyConnect")}"></i>` : "";
    const tag = opts.readOnly ? "span" : "a";
    const link = opts.readOnly ? "" : `${ganttHref(row)} aria-label="${esc(label)}"`;
    return `<${tag} class="${cls}" ${link} style="--from:${from};--span:${span}" title="${esc(title)}"${opts.state === "is-selected" ? ` aria-current="true"` : ""}>${lead}${outside ? "" : `<span>${state ? `${state} ` : ""}${period}</span>`}${handles}${connector}</${tag}>${shortLabel}${tip}`;
  }
  // 片方の日付だけの行の印。終了だけは塗った菱形（「まで」）、開始だけは枠の菱形（「から」）
  function ganttMark(item, g, weekly, readOnly = false) {
    const { row, ref, start, end } = item;
    const date = end || start;
    const isEnd = Boolean(end);
    const overdue = item.overdue;
    const from = dayIndex(date) - dayIndex(g.start);
    const text = `${md(date)} ${isEnd ? "まで" : "から"}${overdue ? `（${t("due")}切れ）` : ""}`;
    const label = `${text}、${ref.title}`;
    const before = weekly && dayIndex(g.end) - dayIndex(date) < 5;
    const tag = readOnly ? "span" : "a";
    const link = readOnly ? "" : `${ganttHref(row)} aria-label="${esc(label)}"`;
    return `<${tag} class="gantt-mark ${isEnd ? "is-end" : "is-start"}${overdue ? " is-overdue" : ""}${before ? " is-label-before" : ""}" ${link} style="--from:${from}" title="${esc(label)}">${overdue ? icon("alert") : ""}<span>${text}</span></${tag}>`;
  }
  // 時間軸の上の帯。月、スプリント、日（週と月の目盛りでは週の頭）の3段
  const ganttSprintStatus = { planned: "予定", active: "進行中", closed: "終了" };
  function ganttSprintDescription(sprint) {
    return `${ganttSprintStatus[sprint.status]} ${sprint.name || t("sprint")} ${sprint.start}から${sprint.end}`;
  }
  function ganttCalendarDetails(holidays, sprints, personal = false) {
    if (!holidays.length && !sprints.length) return "";
    const list = (label, items) => items.length ? `<span class="field-hint" aria-hidden="true">${label}</span><ul class="wrap-anywhere" aria-label="${label}">${items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>` : "";
    return `<details class="table-details gantt-calendar-details"><summary>${personal ? "休日" : `休日と${t("sprint")}の詳細`}</summary>
      ${list("休日", holidays.map(([date, name]) => `${date} ${name || "休日"}`))}
      ${list(t("sprint"), sprints.map(ganttSprintDescription))}
    </details>`;
  }
  function ganttAxis(g, scale, holidays, sprints, personal = false) {
    const today = g.today ?? D.today;
    const first = dayIndex(g.start), last = dayIndex(g.end), days = last - first + 1;
    const cell = (from, span, inner, cls = "", title = "") => `<span class="gantt-cell ${cls}" style="--from:${from};--span:${span}"${title ? ` title="${esc(title)}"` : ""}>${inner}</span>`;
    let months = "";
    for (let i = 0; i < days;) {
      const d = new Date(dayDate(first + i) + "T00:00:00Z"), left = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) / DAY_MS - (first + i);
      const span = Math.min(left, days - i);
      months += cell(i, span, `<span>${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月</span>`);
      i += span;
    }
    const bands = sprints.map((s) => {
      const from = Math.max(dayIndex(s.start), first) - first, to = Math.min(dayIndex(s.end), last) - first;
      const period = `${md(s.start)}〜${md(s.end)}`;
      return cell(from, to - from + 1, `<span>${ganttSprintStatus[s.status]} ${esc(s.name || period)}${s.name ? `<span class="gantt-band-term">${period}</span>` : ""}</span>`, `gantt-band${s.status === "active" ? " is-active" : ""}`, ganttSprintDescription(s));
    }).join("");
    let ticks = "";
    if (scale === "day") {
      for (let i = 0; i < days; i++) {
        const date = dayDate(first + i), wd = new Date(date + "T00:00:00Z").getUTCDay();
        ticks += cell(i, 1, `<b>${+date.slice(8)}</b>${GANTT_WEEKDAY[wd]}`, date === today ? "is-today" : "", holidays.get(date) || "");
      }
    } else {
      for (let i = 0; i < days; i += 7) ticks += cell(i, Math.min(7, days - i), `<span>${scale === "week" ? md(dayDate(first + i)) : +dayDate(first + i).slice(8)}</span>`, "is-week");
    }
    return `<div class="gantt-axis" aria-hidden="true"><div class="gantt-axis-row">${months}</div>${personal ? "" : `<div class="gantt-axis-row">${bands}</div>`}<div class="gantt-axis-row">${ticks}</div></div>`;
  }
  // g: D.gantt。opts: scale（day、week、month）、collapsed（閉じた行の id の Set）、mark（行の id から、バーの状態のクラス is-selected / is-dragging / is-focus への対応）
  let ganttDraftObserver;
  function measureGanttExample() {
    ganttDraftObserver?.disconnect();
    const chart = document.querySelector("[data-gantt-edit-sample]");
    if (!chart) return;
    const lanes = new Map([...chart.querySelectorAll("[data-gantt-draft-lane]")].map((lane) => [lane.dataset.ganttDraftLane, lane]));
    ganttDraftObserver = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const lane = lanes.get(target.dataset.ganttDraftRow);
        if (lane) lane.style.height = `${target.getBoundingClientRect().height}px`;
      }
    });
    chart.querySelectorAll("[data-gantt-draft-row]").forEach((row) => ganttDraftObserver.observe(row));
  }

  function ganttFilterToolbar(g, opts) {
    const rows = ganttResolve(g).filter(({ row }) => row.kind === "task").map(({ ref }) => ref);
    return boardToolbar(null, { ganttRows: [...rows, ...(g.undated || []).map(task).filter(Boolean)], ...opts });
  }

  // 依存の見本は均一な行高で描く。横は日、縦は行を単位にする。
  function ganttDependencyExample(g, items, shown, first, days, scale) {
    const itemOf = new Map(items.map((item) => [item.row.id, item]));
    const rowOf = new Map(shown.map((item, index) => [item.row.id, index + 0.5]));
    const format = (key, fields) => t(key).replace(/\{(\w+)\}/g, (_, name) => fields[name]);
    const lines = [], badges = [], hidden = new Map();
    for (const [a, b] of g.deps) {
      const from = itemOf.get(a), to = itemOf.get(b);
      if (!from || !to) continue;
      const y1 = rowOf.get(a), y2 = rowOf.get(b);
      const conflict = to.start < from.end;
      const relation = format("ganttDependencyRelation", { first: from.ref.title, waiting: to.ref.title });
      const label = esc(conflict ? format("ganttDependencyWarnLabel", { relation, warning: t("ganttDependencyConflict") }) : relation);
      if (y1 === undefined && y2 === undefined) continue;
      if (y1 === undefined || y2 === undefined) {
        const item = y1 === undefined ? to : from;
        const entry = hidden.get(item.row.id) ?? { item, y: y1 ?? y2, relations: [], conflict: false };
        entry.relations.push(label);
        entry.conflict ||= conflict;
        hidden.set(item.row.id, entry);
        continue;
      }
      const x1 = dayIndex(from.end) - first + 1, x2 = dayIndex(to.start) - first;
      const mid = (y1 + y2) / 2;
      const direct = x2 - x1 >= 2;
      const xm = (x1 + x2) / 2;
      const path = direct ? `M${x1} ${y1}H${xm}V${y2}H${x2}` : `M${x1} ${y1}h0.5V${mid}H${x2 - 0.5}V${y2}H${x2}`;
      lines.push(`<g class="gantt-dependency-line${conflict ? " is-conflict" : ""}" role="button" tabindex="0" aria-label="${label}" data-gantt-relation="${label}"><path class="gantt-dependency-hit" d="${path}"/><path class="gantt-dependency-stroke" d="${path}"/><path class="gantt-dependency-arrow" d="M${x2} ${y2}l-0.45 -0.125v0.25z"/></g>`);
      if (conflict) badges.push(`<span class="gantt-dependency-warning" aria-hidden="true" style="--dependency-x:calc(${xm} * var(--gantt-day));--dependency-y:calc(${mid} * var(--gantt-row))">${icon("alert")}</span>`);
    }
    for (const { item, y, relations, conflict } of hidden.values()) {
      const left = dayIndex(item.start || item.end) - first;
      const right = dayIndex(item.end || item.start) - first + 1;
      const dayWidth = { day: 32, week: 16, month: 8 }[scale];
      const side = left * dayWidth < 44 && (days - right) * dayWidth >= 44 ? " is-after" : "";
      const title = esc(format("ganttDependencyHidden", { title: item.ref.title }));
      badges.push(`<button class="gantt-dependency-hidden${side}${conflict ? " is-conflict" : ""}" type="button" style="--dependency-left:calc(${left} * var(--gantt-day));--dependency-right:calc(${right} * var(--gantt-day));--dependency-y:calc(${y} * var(--gantt-row))" data-gantt-relation="${relations.join("&#10;")}" title="${title}" aria-label="${title}">${icon(conflict ? "alert" : "link")}</button>`);
    }
    return `<svg class="gantt-dependency-layer" viewBox="0 0 ${days} ${shown.length}" preserveAspectRatio="none" role="group" aria-label="${t("taskDependencies")}">${lines.join("")}</svg>${badges.join("")}`;
  }

  // 見本では表示する行から起票欄の種類と配置を決める。
  function ganttSampleGaps(shown) {
    const gaps = new Map(), after = new Map();
    const issues = ["story", "bug", "issueTask"];
    let prior, epic, issue;
    for (const item of shown) {
      const { row, depth } = item;
      if (prior && row.kind !== "task") {
        const kinds = row.kind === "epic"
          ? ["epic", ...(epic && !epic.done && issue ? issues : [])]
          : depth === 0
            ? [...(epic ? ["epic"] : []), ...issues]
            : epic && !epic.done ? issues : [];
        if (kinds.length) {
          const parent = depth > 0 || row.kind === "epic" ? epic?.row.id : null;
          gaps.set(row.id, { kinds, parent });
          after.set(prior.row.id, row.id);
          if (issue && !after.has(issue.row.id)) after.set(issue.row.id, row.id);
        }
      }
      if (row.kind === "epic") { epic = item; issue = undefined; }
      if (row.kind === "story") { if (depth === 0) epic = undefined; issue = item; }
      prior = item;
    }
    return { gaps, after };
  }

  function ganttSampleInsert({ kinds, parent }, kind, root = false) {
    const choices = draftKindWords(true);
    const selected = kinds.includes(kind) ? kind : kinds[0];
    const lead = `<select class="select" aria-label="${t("treeAddKind")}" data-gantt-insert-kind data-parent="${parent ?? ""}">${kinds.map((k) => `<option value="${k}"${k === selected ? " selected" : ""}>${esc(choices[k])}</option>`).join("")}</select>`;
    const submit = `<button class="btn is-sm is-primary" type="button" data-gantt-insert-submit>${t("ganttCreate")}</button>`;
    const due = t("due");
    return draftRow("insert", "gantt-gap", t(root ? "ganttRootCreate" : "ganttInsert"), t("ganttInsertPlaceholder"), lead, selected, submit)
      + `<div class="draft-attrs"><span class="row-menu attr-chip">
        <button class="chip chip-btn is-unset" type="button" data-gantt-insert-due-chip aria-haspopup="dialog" aria-expanded="false" aria-label="${due}: 未設定"><span class="chip-text">${due}</span>${icon("chevron")}</button>
        <div class="account-menu-list row-menu-list attr-panel" role="dialog" data-gantt-insert-due-panel aria-label="${due}を選ぶ" hidden>
          <input class="input" type="date" aria-label="${due}" data-gantt-insert-due>
          <button class="menu-item" type="button" data-gantt-insert-clear hidden>${t("dueClear")}</button>
        </div>
      </span></div>`;
  }

  function gantt(g, opts = {}) {
    const personal = opts.personal === true;
    const editing = opts.editing === true;
    const filteredExample = !personal && opts.group !== undefined;
    const weekly = personal || editing || filteredExample || opts.weekly === true;
    const scale = !personal && (editing || opts.weekly === true) ? "week" : opts.scale || "week";
    if (editing) queueMicrotask(measureGanttExample);
    const collapsed = opts.collapsed || new Set();
    const rows = [...g.rows];
    if (editing) {
      for (const x of D.tasks) {
        if (!x.drafted || !x.story) continue;
        const at = rows.findLastIndex((row) => row.id === x.story || row.parent === x.story);
        if (at >= 0) rows.splice(at + 1, 0, { id: x.id, kind: "task", parent: x.story, drafted: true });
      }
    }
    const items = ganttResolve({ ...g, rows });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const first = dayIndex(g.start), days = dayIndex(g.end) - first + 1;
    let shown = items.filter((x) => !ganttAncestorsCollapsed(x.row, byId, collapsed) && (personal || x.start || x.end || (editing && x.row.drafted)));
    if (filteredExample && opts.hideDone) shown = shown.filter((x) => !x.done);
    const groupOf = (x) => opts.group === "assignee" ? x.ref.who : boardCategoryOf(x.ref);
    const groupName = (id) => opts.group === "assignee"
      ? (id ? user(id).name : `${t("assignee")}なし`)
      : (id ? D.categories[id].name : `${t("category")}なし`);
    if (opts.group) {
      shown = shown.filter((x) => x.row.kind === "task").sort((a, b) => {
        const left = groupOf(a), right = groupOf(b);
        return Number(!left) - Number(!right) || groupName(left).localeCompare(groupName(right), "ja");
      });
    }
    const undated = items.filter((x) => !x.start && !x.end).length + (g.undated ? g.undated.length : 0);
    const holidays = new Map(D.admin.holidays.filter(([date]) => date >= g.start && date <= g.end));
    const workspaceSprints = (g.sprints ?? Object.values(D.sprints)).filter((s) => s.ws === D.workspace);
    const sprints = personal ? [] : workspaceSprints.filter((s) => s.end >= g.start && s.start <= g.end);
    let bg = "";
    for (let i = 0; i < days; i++) {
      const date = dayDate(first + i), wd = new Date(date + "T00:00:00Z").getUTCDay();
      const classes = ["gantt-col", (scale !== "month" || i % 7 === 0) && "is-tick",
        (wd === 0 || wd === 6) && "is-weekend", holidays.has(date) && "is-holiday"];
      bg += `<span class="${classes.filter(Boolean).join(" ")}" style="--from:${i}">${holidays.has(date) ? '<i class="gantt-holiday-mark"></i>' : ''}</span>`;
    }
    const edges = weekly ? "" : workspaceSprints.filter((s) => dayIndex(s.start) > first && dayIndex(s.start) < first + days).map((s) => `<i class="gantt-sprint-edge" style="--from:${dayIndex(s.start) - first}"></i>`).join("");
    const rowOf = new Map(shown.map((x, i) => [x.row.id, i]));
    const paths = weekly ? [] : g.deps.filter(([a, b]) => rowOf.has(a) && rowOf.has(b) && [a, b].every((id) => { const x = items.find((y) => y.row.id === id); return x.start && x.end; })).map(([a, b]) => {
      const A = items.find((x) => x.row.id === a), B = items.find((x) => x.row.id === b);
      const x1 = dayIndex(A.end) - first + 1, y1 = rowOf.get(a) + 0.5, x2 = dayIndex(B.start) - first, y2 = rowOf.get(b) + 0.5, xm = Math.min(x1 + 0.5, x2 - 0.5);
      return { d: `M${x1} ${y1}H${xm}V${y2}H${x2}`, x2, y2, name: `${A.ref.title} の後に ${B.ref.title}` };
    });
    const deps = opts.dependencies ? ganttDependencyExample(g, items, shown, first, days, scale) : paths.length ? `<svg class="gantt-deps" viewBox="0 0 ${days} ${shown.length}" preserveAspectRatio="none" aria-hidden="true">${paths.map((p) => `<path d="${p.d}"/>`).join("")}</svg>${paths.map((p) => `<i class="gantt-dep-end" style="--from:${p.x2};--row:${p.y2}" title="${esc(p.name)}"></i>`).join("")}` : "";
    const head = `<thead><tr><th scope="col" class="gantt-title">題</th>${personal ? "" : '<th scope="col" class="gantt-who">担当</th>'}<th scope="col" class="gantt-state">状態</th></tr></thead>`;
    const body = [], lanes = [];
    const blankLane = (id) => `<div class="gantt-lane" data-gantt-draft-lane="${id}"></div>`;
    const { gaps, after } = editing && opts.insertBefore !== false ? ganttSampleGaps(shown) : { gaps: new Map(), after: new Map() };
    const insertBefore = opts.insertBefore === true ? gaps.keys().next().value : opts.insertBefore;
    let activeGroup;
    for (const x of shown) {
      const { row, ref } = x;
      const slot = gaps.get(row.id);
      if (slot && row.id === insertBefore) {
        body.push(`<tr class="gantt-draft gantt-insert-draft" data-gantt-draft-row="insert"><td colspan="3">${ganttSampleInsert(slot, opts.insertKind)}</td></tr>`);
        lanes.push(blankLane("insert"));
      }
      const gap = slot && row.id !== insertBefore
        ? `<button class="gantt-gap" type="button" tabindex="-1" data-gantt-insert="${row.id}" aria-label="${esc(t("ganttAddAboveRow").replace("{title}", ref.title))}"><span>${icon("plus")}</span></button>`
        : "";
      const groupId = personal ? row.workspace : opts.group ? groupOf(x) || "none" : undefined;
      if (groupId !== undefined && groupId !== activeGroup) {
        if (activeGroup !== undefined) body.push("</tbody><tbody>");
        activeGroup = groupId;
        const name = personal ? D.workspaces[groupId]?.name ?? "" : groupName(groupId === "none" ? null : groupId);
        body.push(`<tr class="gantt-group"><th scope="rowgroup" colspan="${personal ? 2 : 3}" title="${esc(name)}">${esc(name)}</th></tr>`);
        lanes.push('<div class="gantt-lane gantt-group"></div>');
      }
      const caret = personal ? "" : x.hasKids ? `<button class="tree-caret" type="button" data-gantt-fold="${row.id}" aria-expanded="${!collapsed.has(row.id)}" aria-label="${esc(ref.title)}の配下を${collapsed.has(row.id) ? "開く" : "閉じる"}">${icon("chevron")}</button>` : `<span class="gantt-caret-gap" aria-hidden="true"></span>`;
      const kind = issueTypeIcon(row.kind === "task" ? "subtask" : row.kind === "story" ? storyIconType(ref) : "epic");
      const who = () => row.kind === "task"
        ? editing ? attrChip({ ...ref, id: row.id, doneAt: x.done ? ref.doneAt || D.today : ref.doneAt }, "who", { icon: true }) : avatarOf(ref.who)
        : `<span class="visually-hidden">${t("assignee")}なし</span>`;
      const status = !weekly || x.overdue ? ganttRowState(x) : x.done ? `${icon("check")} ${t("done")}` : t("ganttOpen");
      const moves = [
        ...(row.kind !== "task" && slot ? [{ attr: `data-gantt-insert="${row.id}"`, label: t("ganttAddAbove"), icon: "plus" }] : []),
        ...(row.kind !== "task" && after.has(row.id) ? [{ attr: `data-gantt-insert="${after.get(row.id)}"`, label: t("ganttAddBelow"), icon: "plus" }] : []),
        ...orderItems({ parent: row.kind !== "epic" }),
      ];
      const menu = () => editing ? rowMenu(ref.title, moves) : "";
      const compact = editing
        ? `<span class="gantt-compact-meta"><span class="gantt-compact-assignee">${who()}</span><span class="gantt-compact-state">${status}</span></span>`
        : weekly ? `<span class="gantt-compact-meta">${personal ? "" : who()}${status}</span>` : "";
      const grip = editing && (row.kind !== "task" || !x.done) ? `<span class="grip" aria-hidden="true">${icon("grip")}</span>` : "";
      body.push(`<tr data-row-id="${row.id}"><th scope="row" class="gantt-title">${gap}<span class="gantt-title-in" style="--row-indent:calc(${personal ? 1 : opts.group ? 0 : x.depth} * var(--space-4))">${grip}${caret}${kind}<a ${ganttHref(row)} title="${esc(ref.title)}"><span>${esc(ref.title)}</span></a>${menu()}</span>${compact}</th>${personal ? "" : `<td class="gantt-who">${who()}</td>`}<td class="gantt-state">${status}</td></tr>`);
      const state = opts.mark && opts.mark[row.id];
      lanes.push(`<div class="gantt-lane">${x.start && x.end ? ganttBar(x, g, { state, weekly, readOnly: personal, editable: opts.barEditing === true, dependencies: opts.dependencies }) : x.start || x.end ? ganttMark(x, g, weekly, personal) : ""}</div>`);
    }
    const createLabel = `${icon("plus")}${t("ganttCreate")}`;
    const footer = editing ? `<tfoot><tr class="gantt-draft gantt-root-draft${opts.rootOpen ? " gantt-insert-draft" : ""}" data-gantt-draft-row="root"><td colspan="3">${opts.rootOpen
      ? ganttSampleInsert({ kinds: Object.keys(draftKindWords(true)), parent: null }, opts.insertKind ?? "task", true)
      : opts.footerHref
        ? `<a class="btn is-sm is-quiet gantt-root-create" aria-label="${t("ganttRootCreateButton")}" href="${esc(opts.footerHref)}">${createLabel}</a>`
        : `<button type="button" class="btn is-sm is-quiet gantt-root-create" aria-label="${t("ganttRootCreateButton")}" data-gantt-root-create>${createLabel}</button>`}</td></tr></tfoot>` : "";
    if (editing) lanes.push(blankLane("root"));
    const todayFrom = dayIndex(g.today ?? D.today) - first;
    const undatedRows = filteredExample ? (g.undated || []).map(task).filter((ref) => ref && (!opts.hideDone || !ref.doneAt)) : [];
    return `${ganttCalendarDetails([...holidays], sprints, personal)}<div class="gantt has-calendar${weekly ? " is-weekly" : ""}${editing ? " has-edit" : ""}${personal ? " is-personal" : ""}"${editing ? " data-gantt-edit-sample" : ""} data-scale="${scale}" style="--gantt-days:${days}${personal || filteredExample ? `;--gantt-min-day:var(--space-${{ day: 8, week: 4, month: 2 }[scale]})` : ""}">
      <table class="gantt-table"><colgroup><col class="is-title">${personal ? "" : '<col class="is-who">'}<col class="is-state"></colgroup>${head}<tbody>${body.join("")}</tbody>${footer}</table>
      <div class="gantt-scroll" tabindex="0" role="group" aria-label="${t("task")}の期間の時間軸（横に送れる）" data-gantt-scroll data-today="${todayFrom}">
        <div class="gantt-time"><div class="gantt-bg" aria-hidden="true">${bg}${edges}</div>${ganttAxis(g, scale, holidays, sprints, personal)}
          <div class="gantt-body">${lanes.join("")}${deps}</div>
          <i class="gantt-today" style="--from:${todayFrom}" aria-hidden="true"></i><span class="gantt-today-label" style="--from:${todayFrom}">今日</span>
        </div>
      </div>
    </div>
    ${filteredExample ? `<details class="table-details gantt-calendar-details"><summary>日付なし ${undatedRows.length} 件${opts.hideDone ? "（絞り込み後）" : ""}</summary><ul class="wrap-anywhere">${undatedRows.map((ref) => `<li><span class="issue-type-title">${issueTypeIcon("subtask")}<a ${ganttHref({ id: ref.id, kind: "task" })}>${esc(ref.title)}</a></span></li>`).join("")}</ul></details>` : `<p class="gantt-undated">${undated ? `<span class="chip">${icon("calendar")}日付のない${t("task")} ${undated} 件</span><span class="field-hint">開始日も${t("due")}も${t("sprint")}も無いため、バーには出ません。</span>` : `<span class="field-hint">日付のない${t("task")}はありません。</span>`}</p>`}`;
  }
  // 表示期間の前後と「今日」の塊（本番の GanttStepNav.svelte）。前後は矢印だけを見せ、名前は aria-label と title で伝える
  function ganttStepNav({ previous = true } = {}) {
    const arrow = (shift, label, cls) => `<button class="step-nav-btn${cls}" type="button" data-gantt-shift="${shift}" aria-label="${label}" title="${label}"${shift < 0 && !previous ? " disabled" : ""}>${icon("chevron")}</button>`;
    return `<div class="step-nav" role="group" aria-label="${t("ganttPeriod")}">${arrow(-1, t("ganttPrevious"), " is-previous")}<button class="step-nav-btn" type="button" data-gantt-today>${t("ganttToday")}</button>${arrow(1, t("ganttNext"), "")}</div>`;
  }
  function ganttToolbar(scale = "week") {
    return `<div class="gantt-toolbar">${ganttStepNav()}<div class="segmented" role="radiogroup" aria-label="目盛り">${GANTT_SCALES.map(([v, l]) => `<label><input type="radio" name="gantt-scale" value="${v}" ${v === scale ? "checked" : ""}><span>${l}</span></label>`).join("")}</div></div>`;
  }
  // 凡例。バーの形と同じ部品を小さく並べ、色だけに頼らず形と文字で読めるようにする
  function ganttLegend(barEditing = false, weekly = false) {
    const swatch = (cls, text, inner = "") => `<li><span class="gantt-key ${cls}" aria-hidden="true">${inner}</span>${text}</li>`;
    return `<ul class="gantt-legend${weekly ? " is-weekly" : ""}">
      ${swatch("is-weekend", "土・日")}${swatch("is-holiday", "休日", '<i class="gantt-holiday-mark"></i>')}
      ${swatch("is-task", "未完了")}${swatch("is-task is-done", t("done"), icon("check"))}${swatch("is-task is-overdue", `${t("due")}切れ`, icon("alert"))}
      ${swatch("is-task is-start-filled", `開始日を${t("sprint")}などから補った端（破線）`)}${swatch("is-mark", "片方の日付だけ（菱形）")}
      ${barEditing ? `<li class="gantt-drag-hint">${t("ganttDragFilledHint")}</li>` : ""}
    </ul>`;
  }

  // スプリントゴールの貼り紙
  function sprintNotice(id, opts = {}) {
    const s = D.sprints[id];
    if (!s.goal) return "";
    return `<article class="notice">
      <span class="notice-label">${t("sprintGoal")}</span>
      <p class="notice-title is-goal">${esc(s.goal)}</p>
      ${opts.showWs !== false ? `<div class="notice-meta"><span>${esc(D.workspaces[s.ws].name)}</span></div>` : ""}
    </article>`;
  }
  function progress(done, all, { markerPercent, markerLabel, detailed = false } = {}) {
    const pct = all > 0 ? Math.min(100, Math.round(done / all * 100)) : 0;
    const value = detailed ? `${t("done")} ${done} / ${all} pt${all > 0 ? `（${pct}%）` : ""}` : `${done} / ${all} pt`;
    const label = detailed ? value : `${t("done")} ${done} / ${all} ${t("points")}`;
    const marker = markerPercent === undefined ? "" : `<i class="progress-marker" style="left:${Math.max(0, Math.min(100, markerPercent))}%" aria-hidden="true"></i>`;
    const visibleValue = detailed ? `${esc(t("done"))} <span class="progress-value">${done} / ${all} pt</span>${all > 0 ? `<span class="progress-value">（${pct}%）</span>` : ""}` : esc(value);
    return `<span class="progress${detailed ? " is-detailed" : ""}"><span class="progress-bar${marker ? " has-marker" : ""}" role="img" aria-label="${esc(label + (marker && markerLabel ? `、${markerLabel}` : ""))}"><span class="progress-fill" style="width:${pct}%"></span>${marker}</span><span class="progress-num">${visibleValue}</span>${marker && markerLabel ? `<span class="progress-legend">${esc(markerLabel)}</span>` : ""}</span>`;
  }

  // 積載量の1行。opts: tolerance、none（未見積もりの件数）、unset（配分未設定）、lead（名前の前に置く HTML）
  function load(name, sub, base, work, opts = {}) {
    const lead = opts.lead || "";
    if (opts.unset) {
      return `<div class="load">
        <div class="load-top">${lead}<span class="load-name">${esc(name)}</span><span class="load-sub">${esc(sub)}</span>
          <span class="load-val">${work.toFixed(1)}<small> h</small></span></div>
        <div class="cap is-unset" role="img" aria-label="配分が未設定なので基準を出せません"></div>
        <div class="load-foot"><span class="verdict is-unknown">配分未設定</span><span class="load-sub">${t("leader")}が配分を決めると出ます</span></div>
      </div>`;
    }
    const tol = opts.tolerance ?? 0.125;
    const none = opts.none || 0;
    const hi = base * (1 + tol), lo = base * (1 - tol);
    const max = Math.max(hi, work, 1) * 1.12;
    let key, label;
    if (work > hi) { key = "is-over"; label = `${icon("alert")}${t("over")}`; }
    else if (work < lo && none) { key = "is-unknown"; label = `未見積もり ${none} 件あり`; }
    else if (work < lo) { key = "is-free"; label = `${icon("check")}余力あり`; }
    else { key = ""; label = `${icon("check")}範囲内`; }
    return `<div class="load">
      <div class="load-top">${lead}<span class="load-name">${esc(name)}</span><span class="load-sub">${esc(sub)}</span>
        <span class="load-val">${work.toFixed(1)}<small> / ${base.toFixed(1)} h</small></span></div>
      <div class="cap ${key}" role="img" aria-label="基準 ${base.toFixed(1)} 時間、作業量 ${work.toFixed(1)} 時間">
        <span class="cap-band" style="left:${(lo / max) * 100}%;width:${((hi - lo) / max) * 100}%"></span>
        <span class="cap-fill" style="width:${(work / max) * 100}%"></span></div>
      <div class="load-foot"><span class="verdict ${key}">${label}</span><span class="load-sub">許容幅 ${lo.toFixed(1)}〜${hi.toFixed(1)} h${none && key !== "is-unknown" ? `・未見積もり ${none} 件` : ""}</span></div>
    </div>`;
  }
  function capacityRows(rows = D.capacity) {
    return rows.map((c) => {
      const u = user(c.who);
      return load(u.name, c.alloc == null ? "配分 —" : `配分 ${c.alloc}%`, c.base, c.work,
        { none: c.none, unset: c.alloc == null, lead: avatarOf(c.who) });
    }).join("");
  }

  // ---- 添付ファイル ----
  // 付く先のキー（タスク、ストーリー、エピックの ID、コメントは "comment:<タスク>:<番号>"）ごとに D.files に持つ。
  // 画像も動画もそれ以外も、1行ずつ並べる（容量、上げた人、上げた日時が読める）。名前を押すとプレビューが開く。
  // 本文に差し込んだ画像だけは、縮小した絵（fileThumb）で出す
  const FILE_ICON = { image: "image", video: "play", file: "file" };
  const FILE_KIND = { image: "画像", video: "動画", file: "ファイル" };
  const filesOf = (key) => D.files[key] || [];
  function findFile(id) {
    for (const key of Object.keys(D.files)) {
      const f = D.files[key].find((x) => x.id === id);
      if (f) return { key, f };
    }
    return null;
  }
  function fileArt(f) {
    return `<span class="file-art ${f.type === "video" ? "is-video" : ""}" aria-hidden="true">${icon(f.type === "video" ? "play" : "image")}${f.length ? `<span class="file-art-time">${f.length}</span>` : ""}</span>`;
  }
  function fileThumb(f) {
    return `<button class="file-thumb" type="button" data-file="${f.id}" aria-label="${f.length ? `${f.length} ` : ""}${esc(f.name)} ${f.size}（${FILE_KIND[f.type]}）を開く">${fileArt(f)} <span class="file-thumb-label"><b>${esc(f.name)}</b> <span>${f.size}</span></span></button>`;
  }
  // 1行。f.state が uploading なら進み、error なら理由を出す
  function fileRow(f, opts = {}) {
    if (f.state === "uploading") {
      return `<div class="file-row">${icon("upload")}<div class="file-main"><span class="file-name">${esc(f.name)}</span>
        <span class="file-meta">${f.snapshot ? "進捗表示の見本（固定）" : "上げています"} ${f.pct}%・${f.size}</span>
        <span class="file-bar" role="progressbar" aria-valuenow="${f.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(f.name)} ${f.snapshot ? "の進捗表示の見本" : "を上げています"}"><span style="width:${f.pct}%"></span></span></div>
        <div class="file-actions"><button class="btn is-sm is-quiet" type="button" data-cancel-file="${f.id}" aria-label="${esc(f.name)} ${f.snapshot ? "の進捗表示の見本を閉じる" : "のアップロードをやめる"}">${f.snapshot ? "閉じる" : "やめる"}</button></div></div>`;
    }
    if (f.state === "error") {
      return `<div class="file-row is-error"${opts.quota ? "" : ' role="alert"'}>${icon("alert")}<div class="file-main"><span class="file-name">${esc(f.name)}</span><span class="file-meta">${esc(f.error)}</span></div>
        <div class="file-actions"><button class="btn is-sm is-quiet" type="button" data-cancel-file="${f.id}" aria-label="${esc(f.name)} のエラー表示を閉じる">閉じる</button></div></div>`;
    }
    if (opts.editor) {
      return `<div class="file-row">${icon("file")}<div class="file-main"><span class="file-name">${esc(f.name)}</span>
        <span class="file-meta">保存すると添付されます・${esc(f.size)}</span></div>
        <div class="file-actions"><button class="btn is-sm is-quiet" type="button" data-remove-editor-file="${esc(f.id)}" aria-label="${esc(f.name)} を添付から外す"${opts.readonly ? " disabled" : ""}>外す</button></div></div>`;
    }
    const nb = (s) => String(s).replace(/ /g, " ");
    return `<div class="file-row">${icon(FILE_ICON[f.type])}<div class="file-main"><button class="file-name" type="button" data-file="${f.id}" aria-label="${esc(f.name)}（${FILE_KIND[f.type]}）を開く">${esc(f.name)}</button>
      <span class="file-meta"><span class="mono">${nb(f.size)}</span>・${esc(user(f.who).name)}・<span class="mono">${nb(f.at)}</span>${f.length ? `・${f.length}` : ""}</span></div>
      <div class="file-actions"><button class="icon-btn" type="button" data-toast="ダウンロードを始めました" aria-label="${esc(f.name)} をダウンロード" title="ダウンロード">${icon("download")}</button>
        <button class="icon-btn is-danger" type="button" data-delete-file="${f.id}" aria-label="${esc(f.name)} を消す" title="消す">${icon("trash")}</button></div></div>`;
  }
  // 上げる場所。使えないときは操作を促さず、理由を読み上げと結ぶ。
  let dropzoneSequence = 0;
  function dropzone(key, opts = {}) {
    if (opts.full ?? D.storage.used >= D.storage.quota) {
      const reasonId = `dropzone-full-${++dropzoneSequence}`;
      return `<div class="dropzone is-disabled" aria-disabled="true" aria-describedby="${reasonId}">${icon("alert")}<span class="dropzone-text"><b>${t("organization")}の添付ファイルが上限（${D.storage.quota} GB）に達しているため、添付できません</b><span id="${reasonId}">${t("admin")}が不要なファイルを消すか、上限を上げると添付できます</span></span></div>`;
    }
    if (opts.readonly || opts.quota) {
      const reasonId = opts.describedby || `dropzone-disabled-${++dropzoneSequence}`;
      return `<div class="dropzone is-disabled" aria-disabled="true" aria-describedby="${esc(reasonId)}">${icon("alert")}
        <span class="dropzone-text"><b>${opts.quota ? "容量上限のため、ファイルを追加できません" : "この欄は読み取り専用です"}</b><span${opts.describedby ? "" : ` id="${esc(reasonId)}"`}>${opts.quota ? "組織の添付容量が上限に達しています。" : "ファイルの追加はできません。"}</span></span>
        <button class="btn is-sm" type="button" disabled aria-describedby="${esc(reasonId)}">${icon("clip")}ファイルの追加はできません</button></div>`;
    }
    if (opts.button) return `<div><button class="btn is-sm is-quiet" type="button" data-pick-file="${key}">${icon("clip")}ファイルを添付</button></div>`;
    return `<div class="dropzone ${opts.over ? "is-over" : ""}" data-drop="${key}">${icon("upload")}
      <span class="dropzone-text"><b>${opts.over ? "離すと添付します" : "ここにファイルをドラッグして添付"}</b><span>1 ファイル 50 MB まで。複数をまとめて選べます。画像は本文やコメントに貼り付けても添付できます</span></span>
      <button class="btn is-sm" type="button" data-pick-file="${key}">${icon("clip")}ファイルを選ぶ</button></div>`;
  }
  // 添付ファイルの一覧と上げる場所。opts.noDrop なら一覧だけ。上げると data-files-for の中だけを描き直す
  function attachments(key, opts = {}) {
    const list = filesOf(key);
    return `<div class="files" data-files-for="${key}" data-files-opts='${JSON.stringify(opts)}'>
      ${list.map((file) => fileRow(file, opts)).join("")}
      ${opts.noDrop ? "" : dropzone(key, opts)}</div>`;
  }
  // 本文を書く共通部品。テーマ切り替えなどで見本を描き直しても、書きかけを保つ。
  const markdownDrafts = new Map();
  const markdownOptions = new Map();
  function markdownEditor(key, opts = {}) {
    if (!D.files[key]) D.files[key] = opts.files || [];
    markdownOptions.set(key, opts);
    const inputId = `markdown-editor-${key}`;
    const quotaId = `${inputId}-quota`;
    const readonlyId = `${inputId}-readonly`;
    const description = opts.quota ? quotaId : opts.readonly ? readonlyId : null;
    return `<div class="field"><label class="field-label" for="${esc(inputId)}">${esc(opts.label || "本文")}</label>
      <div class="markdown-editor" data-markdown-editor="${esc(key)}">
        <textarea class="textarea" id="${esc(inputId)}" data-markdown-input="${esc(key)}" rows="5"${opts.readonly ? " readonly" : ""}${description ? ` aria-describedby="${esc(description)}"` : ""}>${esc(markdownDrafts.get(key) ?? opts.value ?? "")}</textarea>
        ${dropzone(key, { full: false, readonly: opts.readonly, quota: opts.quota, describedby: description })}
        ${opts.quota ? `<p class="field-error" id="${esc(quotaId)}" role="alert">${icon("alert")}組織の添付容量の上限に達しました。管理者が不要なファイルを消すか、運用者に上限の変更を依頼すると添付できます。</p>` : ""}
        ${opts.readonly ? `<p class="field-hint" id="${esc(readonlyId)}">ワークスペースが終了しているため、読むことだけできます。</p>` : ""}
        ${attachments(key, { noDrop: true, editor: true, readonly: opts.readonly, quota: opts.quota })}
        <span class="visually-hidden" role="status" data-editor-notice="${esc(key)}"></span>
      </div></div>`;
  }
  // Markdown に差し込んだ画像。消したファイルは「見つかりません」と出す
  function mdImage(alt, id) {
    const hit = findFile(id);
    if (!hit) return `<div class="file-row is-error">${icon("image")}<div class="file-main"><span class="file-name">${esc(alt)}</span><span class="file-meta">ファイルが見つかりません。消されたか、まだ上げ終わっていません</span></div></div>`;
    return `<figure class="md-figure">${fileThumb(hit.f)}</figure>`;
  }
  // 本文の段落。"![説明](ファイルの ID)" だけの行は画像として出す
  function mdBody(lines) {
    return lines.map((b) => {
      const m = /^!\[(.*)\]\((\w+)\)$/.exec(b);
      return m ? mdImage(m[1], m[2]) : `<p>${esc(b)}</p>`;
    }).join("");
  }
  // Markdown の本文の見本。本番は Markdown.svelte が markdown.ts の安全な節を MarkdownBlocks.svelte で描く。
  // 見出しは `#` を h3 にした形（始まりの段の既定）。h6 で止まるので、4段目からは h6 のまま、大きさは Markdown の段のクラス（doc-h1 から doc-h6）で決まる。
  // 密なリストは段落を <p> で包まない。リンクは新しいタブで開くことを、aria-describedby が指す隠した文で添える（リンクの名前にも、チェックリストの箱の名前にも入らない）。
  // kind: all（既定）、unsafe（リンクにしないもの）、plain（変換を待つ間と時間切れの、書かれたままの文字。注記つき）
  function markdownSample(kind = "all") {
    const newTab = (id) => `<span id="${id}" hidden>${t("markdownNewTab")}</span>`;
    if (kind === "plain") {
      return `<p class="props-note">${t("markdownPlainNote")}</p>
      <div class="doc-box is-plain">## 結果を確かめる手順\n\nログインしてから /aoba を開き、**一覧が出る**ことを確かめる。\n\n- [ ] 一覧が出る</div>`;
    }
    if (kind === "unsafe") {
      return `<div class="doc-box">
        <p class="doc-literal">&lt;script&gt;alert(1)&lt;/script&gt;</p>
        <p>&lt;img src=x onerror=alert(1)&gt;を<span class="doc-literal">&lt;b&gt;含む&lt;/b&gt;</span>行も、文字のまま出る。</p>
        <p>相対リンク /aoba/w/1?task=2 と mailto:ayu@example.com は文字のまま出る。</p>
        <p><a href="https://example.com/diagram.png" rel="noopener noreferrer" target="_blank" aria-describedby="md-newtab-u">構成図</a>（外部の画像は読み込まず、リンクにする）</p>
        ${newTab("md-newtab-u")}
      </div>`;
    }
    return `<div class="doc-box">
      <h3 class="doc-h1">結果を確かめる手順</h3>
      <p>ログインしてから <code>/aoba</code> を開き、<strong>一覧が出る</strong>ことを確かめる。<em>古い画面</em>は<del>残さない</del>。詳しくは <a href="https://example.com/guide" rel="noopener noreferrer" target="_blank" aria-describedby="md-newtab-a">手引き</a> を読む。</p>
      <h4 class="doc-h2">段取り</h4>
      <ol><li>組織を選ぶ</li><li>ワークスペースを開く<ul><li>一覧が出る</li><li>空なら案内が出る</li></ul></li></ol>
      <h5 class="doc-h3">確かめること</h5>
      <ul role="list">
        <li class="is-task"><input type="checkbox" checked disabled aria-labelledby="md-task-a"><div id="md-task-a">一覧が出る</div></li>
        <li class="is-task"><input type="checkbox" disabled aria-labelledby="md-task-b"><div id="md-task-b">空の案内が出る</div></li>
      </ul>
      <h6 class="doc-h4">順序のある確認</h6>
      <ol>
        <li class="is-task"><input type="checkbox" checked disabled aria-labelledby="md-task-c"><div id="md-task-c">ログインする</div></li>
        <li class="is-task"><input type="checkbox" disabled aria-labelledby="md-task-d"><div id="md-task-d">組織を切り替える</div></li>
      </ol>
      <h6 class="doc-h5">見出し5</h6>
      <h6 class="doc-h6">見出し6</h6>
      <blockquote><p>見た目はライトとダークで確かめる。</p><p>色は役割の変数だけを使う。</p></blockquote>
      <pre tabindex="0" role="region" aria-label="${t("markdownCodeRegion")}"><code>pnpm test
pnpm check
const looooooooooooooooooooooooooooooooooongLine = "コードの長い1行は、枠をはみ出さず、横にスクロールする";</code></pre>
      <hr>
      <div class="doc-table" tabindex="0" role="region" aria-label="${t("markdownTableRegion")}"><table>
        <thead><tr><th scope="col">画面</th><th scope="col" class="is-center">状態</th><th scope="col" class="is-right">件数</th><th scope="col">担当</th><th scope="col">期限</th><th scope="col">メモ</th></tr></thead>
        <tbody>
          <tr><td>バックログ</td><td class="is-center">確認済み</td><td class="is-right">12</td><td>ayu</td><td>10/27</td><td>幅が足りない表は、枠の中で横に動かせる</td></tr>
          <tr><td>スプリント</td><td class="is-center">確認中</td><td class="is-right">5</td><td></td><td></td><td></td></tr>
        </tbody>
      </table></div>
      <p><span class="doc-literal">入れ子の上限を超えた分や、
生の HTML は、改行を保って文字で出る。</span></p>
      ${newTab("md-newtab-a")}
    </div>`;
  }
  // 使っている量と上限。80% を超えたら is-warn、上限に達したら is-full
  // opts.unit は量の単位（既定 GB）、opts.note は下に添える文
  function storageBytes(bytes) {
    if (bytes < 1024 ** 2) return `${bytes.toLocaleString("ja-JP")}\u00a0B`;
    const unit = bytes >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2;
    return `${(Math.floor(bytes / unit * 10) / 10).toLocaleString("ja-JP")}\u00a0${unit === 1024 ** 3 ? "GB" : "MB"}`;
  }
  function meter(used, quota, opts = {}) {
    const unit = opts.unit || "GB";
    const pct = Math.min(100, Math.floor((used / quota) * 100));
    const key = used >= quota ? "is-full" : used / quota > 0.8 ? "is-warn" : "";
    const label = `上限 ${quota} ${unit} のうち ${used} ${unit}（${pct}%）`;
    const state = key === "is-full" ? `<span class="chip is-danger">${icon("alert")}上限に達しています</span>`
      : key ? `<span class="chip is-warn">${icon("alert")}${opts.storage ? "上限の80%を超えています" : `上限の ${pct}%`}</span>` : `<span class="props-note">上限の ${pct}%</span>`;
    if (opts.small) {
      return `<div class="meter meter-small ${key}"><span class="meter-small-top"><span class="mono">${used} / ${quota} ${unit}</span>${key ? `<span class="verdict is-over">${icon("alert")}${pct}%</span>` : ""}</span>
        <div class="meter-bar" role="img" aria-label="${label}"><span style="width:${pct}%"></span></div></div>`;
    }
    return `<div class="meter ${key}"><div class="meter-top"><span class="meter-num">${used}<small> / ${quota} ${unit}</small></span>${state}</div>
      <div class="meter-bar" role="img" aria-label="${label}"><span style="width:${pct}%"></span></div>
      <span class="props-note">${opts.note || `縦の線は 80% の位置。超えると${t("admin")}に通知します。`}</span></div>`;
  }

  // ---- タスクの詳細（横、真ん中、ページ全体、新しいタブ） ----
  // mode は端末の localStorage に覚え、次に開くタスクも同じ形で出す（task.html はページ全体の見本）
  // drafts は書いている途中の欄の値（title、link、body、fields）。手を止めるか欄を離れると保存し、保存した値と同じになる
  // view は見本の状態の切り替え（読み込み中、読めない、閉じたワークスペースの読み取り専用）。errors は欄の下に出す理由
  // commentEditing は直している途中のコメントの番号
  const drawer = { id: null, tab: "comments", opener: null, mode: readDrawerMode(), view: null, errors: {}, drafts: {}, commentEditing: null,
    // 見本の状態の切り替え（カタログの drawerDemo が使う）。commentsView はコメントの読み込み（loading、failed、reloadFailed）
    // adjacent は前後のタスク（{ prev, next }。順を渡さない画面は null）。undefined なら画面の行から求める（drawerAdjacent）
    commentsView: null, commentViewer: null, commentBlocked: null, adjacent: undefined,
    // kind は開いているものの種類（task、story、epic）。ストーリーの引き出し（本番の StoryDrawer）は id にストーリーの id を持ち、
    // 開き方は横と真ん中だけ。canDelete は削除できる人か（偽なら「⋯」に削除を出さず、理由を本文の下に出す）、
    // parentFinished は親のエピックが完了している（ストーリーの完了と取り消しを押せなくする）見本の状態
    kind: "task", canDelete: true, parentFinished: false, remaining: null };
  const drawerReadOnly = () => drawer.view === "readonly";
  const isStoryDrawer = () => drawer.kind === "story";
  const isEpicDrawer = () => drawer.kind === "epic";
  const isTreeDrawer = () => isStoryDrawer() || isEpicDrawer();
  const drawerNoun = () => t(drawer.kind);
  function readDrawerMode() {
    try { const mode = localStorage.getItem("sq-design-task-open-mode"); return ["side", "center", "page", "tab"].includes(mode) ? mode : "side"; }
    catch { return "side"; }
  }
  // ストーリーの引き出しは横と真ん中だけ（ページ全体と新しいタブは、タスクの画面があるタスクの形）
  function shownDrawerMode() {
    if (isTreeDrawer() && (drawer.mode === "page" || drawer.mode === "tab")) return "side";
    return drawer.mode === "center" && matchMedia("(max-width: 620px)").matches ? "side" : drawer.mode;
  }
  // 今描いている形。ページ全体の見本（task.html）はページ全体、それ以外は横か真ん中（狭い幅の真ん中は横）
  function renderedDrawerMode() { return location.pathname.endsWith("/task.html") && !isTreeDrawer() ? "page" : shownDrawerMode() === "center" ? "center" : "side"; }
  // 開き方は押した時点で実行するボタンの組。select にすると、矢印キーを押すだけで確認なしに遷移してしまう
  function drawerModeButtons() {
    const narrow = matchMedia("(max-width: 620px)").matches, now = renderedDrawerMode();
    // 中身はアイコンだけで、名前は aria-label と title に持つ（前後のボタンと同じ形）
    const buttons = [["side", "横", "panel"], ["center", "真ん中", "centered"], ["page", "ページ全体", "maximize"], ["tab", "新しいタブ", "external"]]
      .filter(([v]) => (v !== "center" || !narrow) && (!isTreeDrawer() || v === "side" || v === "center"))
      .map(([v, label, glyph]) => `<button class="pill" type="button" data-drawer-mode="${v}" aria-label="${label}" title="${label}" aria-pressed="${now === v}">${icon(glyph)}</button>`).join("");
    // 選べる形が1つだけ（ストーリーの狭い幅）なら、切り替えの組ごと出さない（本番の Drawer と同じ）
    return buttons.length < 2 ? "" : `<span class="drawer-mode" role="group" aria-label="開き方">${buttons}</span>`;
  }
  // 前後のタスクへ移るボタン（本番は Drawer.svelte と task-order.ts）。順は開いた画面に今見えているタスクの行を、画面の上から下の順に並べたもの。
  // 畳んだ枝の中（[hidden]）と、引き出しやアシスタントの中の行は数えない。端では null で、ボタンは aria-disabled。
  // 順に無いとき、ページ全体、画面が順を渡さないときは null を返し、ボタンを出さない。drawer.adjacent は見本の状態の切り替え（カタログの drawerDemo が使う）
  function drawerAdjacent() {
    if (isEpicDrawer()) return null;
    if (drawer.adjacent !== undefined) return drawer.adjacent;
    if (renderedDrawerMode() === "page") return null;
    // ストーリーの引き出しは、画面に見えているストーリーの題のリンク（data-story）の並びで前後を決める
    const attr = isStoryDrawer() ? "data-story" : "data-task";
    const ids = [...new Set([...document.querySelectorAll(`[${attr}]`)]
      .filter((el) => !el.closest("#drawer, #assist-panel, #assist-palette, [hidden]")).map((el) => el.getAttribute(attr)))];
    const at = ids.indexOf(drawer.id);
    return at < 0 ? null : { prev: ids[at - 1] ?? null, next: ids[at + 1] ?? null };
  }
  // キーの先が文字を打つ場所か（本番は shortcut-keys.ts の isTypingTarget）。文字や数字を入れる型の input、textarea、select、contenteditable。
  // ポイントの radio のように文字を打たない型の input では、[ ] で移れる
  const TEXT_INPUT_TYPES = ["", "text", "search", "url", "email", "tel", "password", "number", "date", "datetime-local", "month", "week", "time"];
  function isTypingTarget(el) {
    if (!el) return false;
    if (el.isContentEditable === true) return true;
    const tag = (el.tagName || "").toUpperCase();
    return tag === "TEXTAREA" || tag === "SELECT" || (tag === "INPUT" && TEXT_INPUT_TYPES.includes((el.type || "").toLowerCase()));
  }
  function drawerStepButtons() {
    const adjacent = drawerAdjacent();
    if (!adjacent) return "";
    // 読み上げの名前は変えず、title にだけキーを添える。キーは aria-keyshortcuts でも伝える。端で押せないときの title は理由（先頭です／最後です）
    const button = (delta, label, key, glyph, has, edge) => `<button class="pill" type="button" data-drawer-step="${delta}" aria-label="${label}" aria-keyshortcuts="${key}" title="${has ? `${label}（${key}）` : edge}" aria-disabled="${!has}">${icon(glyph)}</button>`;
    const noun = drawerNoun();
    return `<span class="drawer-steps" role="group" aria-label="前後の${noun}">${button(-1, `前の${noun}`, "[", "up", adjacent.prev, "先頭です")}${button(1, `次の${noun}`, "]", "down", adjacent.next, "最後です")}</span>`;
  }
  // 前後へ移る。書きかけがあれば、閉じるときと同じ確認を挟む（force は捨てると決めた後）。閉じたときの戻り先は、最後に表示したタスクの行。
  // ボタン（viaButton）で移ったときは、押したのと同じ向きのボタンへフォーカスを戻す（端で押せないなら見出し）。キー（[ ]）のときは見出し
  // 書きかけの確認で「捨てる」を選んだ後に続ける操作。確認を出す入口ごとに1つだけ持ち（mode: 形を替える、step: 前後へ移る、open: 別のタスクを開く、null: 閉じる）、確認が閉じたら消す
  let pendingDrawer = null;
  function askDiscardDraft(next) { pendingDrawer = next; DIALOGS.discardDraft(); }
  function stepDrawer(delta, force = false, viaButton = false) {
    const adjacent = drawerAdjacent();
    const id = adjacent && (delta < 0 ? adjacent.prev : adjacent.next);
    if (!id) return;
    if (!force && drawerHasDraft()) { askDiscardDraft({ kind: "step", delta, viaButton }); return; }
    resetDrawerFor(id, id, drawer.kind, true);
    renderDrawer();
    const again = viaButton && document.querySelector(`#drawer [data-drawer-step="${delta}"]:not([aria-disabled="true"])`);
    if (again) { again.focus(); return; }
    const heading = document.querySelector("#drawer h2");
    if (heading) { heading.tabIndex = -1; heading.focus(); }
  }
  function saveDrawerMode(mode) {
    try { localStorage.setItem("sq-design-task-open-mode", mode); drawer.mode = mode; } catch { drawer.mode = "side"; }
  }
  function changeDrawerMode(mode, force = false) {
    // 描いている形と同じ形を押したときは、移らずに既定だけを保存する
    if (mode === renderedDrawerMode()) { saveDrawerMode(mode); renderDrawer(); return; }
    if (!force && drawerHasDraft()) { askDiscardDraft({ kind: "mode", mode }); return; }
    const id = drawer.id;
    if (mode === "tab") {
      // 開けなかったら（遮断された）、詳細も既定もそのままにする
      const opened = window.open(`task.html?task=${encodeURIComponent(id)}`, "_blank");
      if (!opened) { toast(`${icon("alert")}新しいタブを開けませんでした`); return; }
      opened.opener = null;
      saveDrawerMode(mode); closeDrawer(true);
      return;
    }
    saveDrawerMode(mode);
    if (mode === "page") {
      sessionStorage.setItem("sq-design-task-return", location.href); location.href = `task.html?task=${encodeURIComponent(id)}`;
      return;
    }
    if (location.pathname.endsWith("/task.html")) { location.href = `backlog.html?task=${encodeURIComponent(id)}`; return; }
    const kind = drawer.kind, shown = { canDelete: drawer.canDelete, view: drawer.view };
    closeDrawer(true); openDrawer(id, drawer.opener, false, null, kind);
    // 見本の状態（削除できない人）は、開き方を替えても持ち越す
    if (drawer.id === id) { Object.assign(drawer, shown); renderDrawer(); document.querySelector("#drawer [data-close-drawer]")?.focus(); }
  }
  // 画面の幅が 620px を越えたら、真ん中のボタンを出し入れする
  matchMedia("(max-width: 620px)").addEventListener("change", () => renderDrawer());
  // 欄ごとに、押せば書ける。タイトル、リンク、本文、決まった欄は、いつも入力欄で、「編集」「保存」のボタンは無い。
  // 手を止めて 1.5 秒たつか、欄を離れるか、1 行の欄で Enter を押すと自動で保存し、欄の横に保存の状態（.save-state）を出す。
  // Esc は保存していない書きかけを保存した値に戻す。ポイントと期日は選んだら保存する
  const SAVE_TEXT = { saved: "保存しました", failed: "保存できませんでした" };
  function saveStateHtml(name) {
    return `<span class="save-state" data-save-state="${name}" role="status"></span>`;
  }
  // ページ全体は画面に h1 が無いので題を h1 にする（本番の TaskDrawer と同じ）。横と真ん中は h2
  const drawerTitleTag = () => (renderedDrawerMode() === "page" ? "h1" : "h2");
  function drawerTitleHtml(x) {
    const marker = issueTypeIcon(isEpicDrawer() ? "epic" : isStoryDrawer() ? storyIconType(x) : "subtask");
    if (drawerReadOnly()) return `<${drawerTitleTag()} class="drawer-title issue-type-title">${marker}${x.issue_key ? issueKey(x) : ""}<span id="drawer-title">${titleOf(x)}</span></${drawerTitleTag()}>`;
    // 取り込み元のタイトルは、ここでは変えられない（書けないことを添える）
    if (x.src) return `<${drawerTitleTag()} class="drawer-title issue-type-title">${marker}${x.issue_key ? issueKey(x) : ""}<span id="drawer-title">${titleOf(x)}</span></${drawerTitleTag()}><span class="props-note">取り込んだ${t("task")}のタイトルは、ここでは直せません</span>`;
    return `<${drawerTitleTag()} class="visually-hidden"><span id="drawer-title">${titleOf(x)}</span></${drawerTitleTag()}>
      <div class="field"><label class="visually-hidden" for="drawer-edit-title">タイトル</label><div class="input-row"><span>${marker}</span>${x.issue_key ? issueKey(x) : ""}
        <input class="input" id="drawer-edit-title" data-drawer-input="title" value="${esc(drawer.drafts.title ?? x.title)}" autocomplete="off"></div>
        <span class="field-error" role="alert" data-drawer-error="title"${drawer.errors.title ? "" : " hidden"}>${drawer.errors.title ? `${icon("alert")}${drawer.errors.title}` : ""}</span>${saveStateHtml("title")}</div>`;
  }
  // 完了したタスクのポイントと、閉じたワークスペースは読み取り専用。薄めず（is-readonly）、鍵と理由の文で示す
  function drawerPointsHtml(x) {
    const locked = !!x.doneAt || drawerReadOnly();
    const choices = ["", 0, 1, 2, 3, 5, 8, 13].map((v) => `<label><input type="radio" name="drawer-pts" value="${v}" data-drawer-pts${v === "" ? ` aria-label="未見積もり"` : ""}${String(x.pts ?? "") === String(v) ? " checked" : ""}${locked ? " disabled" : ""}><span>${v === "" ? "未" : v}</span></label>`).join("");
    const reason = x.doneAt ? `<span class="props-note" id="drawer-pts-reason">${icon("lock")}${t("done")}した${t("task")}の${t("points")}は直せません</span>` : "";
    return `<div class="segmented${locked ? " is-readonly" : ""}" role="radiogroup" aria-label="${t("points")}"${x.doneAt ? ` aria-describedby="drawer-pts-reason"` : ""}>${choices}</div>${reason}`;
  }
  // 担当。アバターと選択欄で、選んだら保存する。候補はワークスペースに今所属している人で、今の担当が抜けていれば「名前（離脱済み）」で残す。
  // 終了したワークスペースと完了したタスクは、アバターと名前だけ（完了したタスクは理由を添える）
  function drawerAssigneeHtml(x) {
    const who = x.who ? user(x.who) : null;
    const label = who ? `${esc(who.name)}${who.left ? "（離脱済み）" : ""}` : "担当なし";
    const lock = x.doneAt ? `<span class="props-note">${icon("lock")}${t("done")}した${t("task")}の${t("assignee")}は替えられません</span>` : "";
    if (x.doneAt || drawerReadOnly()) return `${avatarOf(x.who)}<span>${label}</span>${lock}`;
    const candidates = Object.entries(D.users).filter(([id, u]) => !u.left || id === x.who);
    return `${avatarOf(x.who)}<select class="select" aria-label="${t("assignee")}"><option value=""${who ? "" : " selected"}>担当なし</option>${candidates.map(([id, u]) => `<option value="${id}"${id === x.who ? " selected" : ""}>${esc(u.name)}${u.left ? "（離脱済み）" : ""}</option>`).join("")}</select>`;
  }
  function drawerDueHtml(x) {
    const d = dueOf(x);
    // 終了したワークスペースでは、入力欄にせず文字で出す（空は「—」）。期限の印は同じく出す（バックログの行と同じ部品）
    if (drawerReadOnly()) return `<span>${x.due || "—"}</span>${d ? taskDue(x) : ""}`;
    return `<input class="input" type="date" data-drawer-due aria-label="${t("due")}" value="${x.due || ""}">
      ${x.due ? `<button class="link-btn" type="button" data-drawer-due-clear>クリア</button>` : ""}
      ${d ? taskDue(x) : ""}${d && d.fromSource ? `<span class="props-note">取り込み元の期限。ここでは変えられません</span>` : ""}
      ${drawer.errors.due ? `<span class="field-error" role="alert">${icon("alert")}${drawer.errors.due}</span>` : ""}`;
  }
  function drawerLinkHtml(x) {
    const open = x.link ? `<a class="btn is-sm" data-drawer-open href="${esc(x.link)}" target="_blank" rel="noopener noreferrer" aria-label="リンクを新しいタブで開く">開く</a>` : "";
    if (drawerReadOnly()) return x.link ? `<span class="source-key">${icon("link")} ${esc(x.link)}</span>${open}` : "—";
    // 断られた理由は欄の下に出し、入力は残す。「開く」は保存した値にだけ付く
    const err = drawer.errors.link;
    return `<div class="field${err ? " is-invalid" : ""}"><label class="field-label visually-hidden" for="drawer-edit-link">リンク</label>
      <input class="input is-inline" id="drawer-edit-link" type="url" data-drawer-input="link" placeholder="リンクを足す（https://）" value="${esc(drawer.drafts.link ?? x.link ?? "")}" autocomplete="off"${err ? ` aria-describedby="drawer-edit-link-error"` : ""}>
      <span class="field-error" id="drawer-edit-link-error" role="alert" data-drawer-error="link"${err ? "" : " hidden"}>${err ? `${icon("alert")}${err}` : ""}</span>${saveStateHtml("link")}</div>${open}`;
  }
  function drawerBodyHtml(x, unboxed = false) {
    const fieldClass = unboxed ? "field is-unboxed" : "field";
    if (drawerReadOnly()) return `<div class="${fieldClass}"><span class="field-label">本文</span><div class="doc-box${x.body ? "" : " is-empty"}">${x.body ? mdBody(x.body) : "まだ書かれていません。"}</div></div>`;
    if (x.src) return `<div class="${fieldClass}"><span class="field-label">本文</span><div class="doc-box"><p class="props-note">取り込み元の本文は <span class="mono">${esc(x.src.key)}</span> で開いて読みます。ここには Banmen のメモを書けます。</p></div></div>`;
    return `<div class="${fieldClass}"><div class="field-head"><label class="field-label" for="drawer-edit-body">${unboxed ? `${icon("pen")} ` : ""}本文</label>${saveStateHtml("body")}</div>
      <div class="slash-wrap"><textarea class="textarea is-inline" id="drawer-edit-body" data-drawer-input="body" data-slash aria-describedby="drawer-edit-body-hint" placeholder="まだ書かれていません。押して書きます">${esc(drawer.drafts.body ?? (x.body || []).join("\n"))}</textarea></div>
      <span class="field-hint" id="drawer-edit-body-hint">Markdown で書けます。見出しは <code>#</code> が小見出しの大きさから始まります。行の先頭で <code>/</code> を打つと、見出しや箇条書きを入れる小窓が開きます。</span></div>`;
  }
  // 決まった欄（詳細・受け入れ条件）。本文と同じく、いつも書ける欄
  function drawerFieldsHtml(x) {
    const saved = fieldsText(x);
    const label = `${icon("pen")} ${t("detail")}・${t("ac")}`;
    if (drawerReadOnly()) {
      return `<div class="field is-unboxed"><span class="field-label">${label}</span><div class="doc-box${saved ? "" : " is-empty"}">${saved ? mdBody(saved.split("\n")) : `まだ書かれていません。`}</div></div>`;
    }
    return `<div class="field is-unboxed"><div class="field-head"><label class="field-label" for="drawer-edit-fields">${label}</label>${saveStateHtml("fields")}</div>
      <div class="slash-wrap"><textarea class="textarea is-inline" id="drawer-edit-fields" data-drawer-input="fields" data-slash placeholder="まだ書かれていません。">${esc(drawer.drafts.fields ?? saved)}</textarea></div></div>`;
  }
  // コメントの1件。見出し（名前、日時、編集済み）の右に、許された操作だけを出す（自分のコメントは「編集」と「削除」、
  // リーダーは人のコメントの「削除」）。「編集」は本文がその場で書く欄に替わり、「削除」は確かめてから消す。
  // 消したものは「削除されました」、本人以外（リーダー）が消したら「〇〇が削除しました」と残す。終了したワークスペースでは操作を出さない
  // drawer.commentViewer は見る人（見本で一般のメンバーの見え方を出すとき。既定は自分）。
  // drawer.commentBlocked は、直している途中に消されたコメントの番号（書きかけを欄に残し、「保存」を出さずに知らせる）
  function commentHtml(x, c, i) {
    const viewer = drawer.commentViewer || D.me;
    const mine = c.who === viewer;
    const leader = user(viewer).role === "leader";
    const blocked = drawer.commentBlocked === i;
    const editing = (drawer.commentEditing === i && !c.deleted && !drawerReadOnly()) || blocked;
    const actions = drawerReadOnly() || c.deleted || editing ? "" : [
      mine ? `<button class="btn is-sm is-quiet" type="button" data-comment-edit="${i}">編集</button>` : "",
      mine || leader ? `<button class="btn is-sm is-quiet" type="button" data-comment-delete="${i}">削除</button>` : "",
    ].join("");
    const deletedText = c.deletedBy && c.deletedBy !== c.who ? `${esc(user(c.deletedBy).name)}が削除しました` : "削除されました";
    const body = editing
        ? `<div class="edit-form"><div class="field${blocked ? " is-invalid" : ""}"><label class="field-label visually-hidden" for="comment-edit-${i}">コメントを直す</label>
            <textarea class="textarea" id="comment-edit-${i}" data-comment-input${blocked ? ` aria-describedby="comment-edit-${i}-error"` : ""}>${esc(drawer.drafts.commentEdit ?? c.body ?? "テンプレートの文面を、敬語にそろえて直しました。")}</textarea>
            ${blocked ? `<span class="field-error" id="comment-edit-${i}-error" role="alert">${icon("alert")}このコメントは削除されました。書きかけの文は欄に残しています。</span>` : ""}</div>
            <div class="edit-actions">${blocked ? "" : `<button class="btn is-primary is-sm" type="button" data-comment-save="${i}">保存</button>`}<button class="btn is-sm is-quiet" type="button" data-comment-cancel="${i}">取り消し</button></div></div>`
      : c.deleted
        ? `<p class="comment-body">${deletedText}</p>`
        : `<div class="comment-body"><div class="doc-box">${mdBody([c.body])}</div></div>`;
    const files = !c.deleted && filesOf(`comment:${x.id}:${i}`).length
      ? `<div class="comment-files">${filesOf(`comment:${x.id}:${i}`).map(fileRow).join("")}</div>` : "";
    return `<div class="comment${c.deleted ? " is-deleted" : ""}">${avatarOf(c.who)}<div>
      <div class="comment-head"><b>${esc(user(c.who).name)}</b><span class="mono">${c.at}</span>${c.edited ? "<span>編集済み</span>" : ""}${actions ? `<span class="comment-actions">${actions}</span>` : ""}</div>
      ${body}${files}</div></div>`;
  }
  // ?personal で自分用の依頼先を確認する。既存の選択欄と入力欄だけを使う。
  D.delegatees = D.delegatees || [{ id: "sample-delegatee", name: "架空の依頼先" }];
  function drawerDelegateeHtml(x) {
    if (!new URLSearchParams(location.search).has("personal")) return "";
    const selected = D.delegatees.find((row) => row.id === x.delegatee);
    const content = x.doneAt || drawerReadOnly()
      ? `<span>${esc(selected?.name || t("delegateeNone"))}</span><span class="props-note">${t("delegateeReadonly")}</span>`
      : `<select class="select" id="drawer-delegatee" data-delegatee-select><option value="">${t("delegateeNone")}</option>${D.delegatees.map((row) => `<option value="${row.id}"${row.id === x.delegatee ? " selected" : ""}>${esc(row.name)}</option>`).join("")}</select>
         <form class="field" data-delegatee-create><label class="visually-hidden" for="drawer-delegatee-new">${t("delegateeNew")}</label><input class="input" id="drawer-delegatee-new" placeholder="${t("delegateeNew")}" maxlength="50" required><button class="btn is-sm" type="submit">${t("delegateeAdd", { name: "新しい名前" })}</button></form>`;
    return `<div><dt>${x.doneAt || drawerReadOnly() ? t("delegatee") : `<label for="drawer-delegatee">${t("delegatee")}</label>`}</dt><dd>${content}</dd></div>`;
  }
  document.addEventListener("change", (event) => {
    if (!event.target.matches("[data-delegatee-select]")) return;
    const x = drawerItem();
    x.delegatee = event.target.value || null;
    if (x.delegatee && !x.who) x.who = D.me;
    renderDrawer();
  });
  document.addEventListener("submit", (event) => {
    if (!event.target.matches("[data-delegatee-create]")) return;
    event.preventDefault();
    const name = event.target.querySelector("input").value.trim();
    if (!name) return;
    let row = D.delegatees.find((entry) => entry.name === name);
    if (!row) { row = { id: `sample-${Date.now()}`, name }; D.delegatees.push(row); }
    const x = drawerItem(); x.delegatee = row.id; if (!x.who) x.who = D.me;
    renderDrawer(); document.getElementById("drawer-delegatee-new")?.focus();
  });
  // 2つのタブの中身は描いたまま隠す（本番は書きかけのコメントを、タブを切り替えても保つ）。左右の矢印キーでタブを移る
  const taskDependencyPairs = () => D.taskDependencies || [];
  const taskDependencyStatus = (x) => t(x.doneAt ? "done" : "taskDependencyIncomplete");
  function drawerTaskDependencies(x) {
    const section = (direction, relatedId) => {
      const title = t(direction);
      const related = taskDependencyPairs().map(relatedId).filter(Boolean).map(task).filter(Boolean);
      const rows = related.map((item) => {
        const label = t("taskDependencyRemoveLabel").replace("{relation}", title).replace("{title}", () => esc(item.title));
        return `<li><span class="party-list-text">${esc(item.title)}</span><span class="chip${item.doneAt ? " is-done" : ""}">${taskDependencyStatus(item)}</span>
          ${drawerReadOnly() ? "" : `<button class="icon-btn party-list-end" type="button" aria-label="${label}" title="${label}">${icon("x")}</button>`}</li>`;
      });
      return `<h4 class="field-label">${title}</h4>${rows.length ? `<ul class="party-list">${rows.join("")}</ul>` : `<p class="props-note">${t("taskDependencyNone")}</p>`}`;
    };
    return `<section aria-label="${t("taskDependencies")}">
      <h3 class="section-title">${t("taskDependencies")}</h3>
      ${section("taskDependencyPrerequisites", ([prior, waiting]) => waiting === x.id ? prior : null)}
      ${section("taskDependencyDependents", ([prior, waiting]) => prior === x.id ? waiting : null)}
      ${drawerReadOnly() ? "" : `<button class="btn is-sm" type="button" data-dialog="taskDependency" data-dependency-task="${esc(x.id)}">${t("taskDependencyChoose")}</button>`}
    </section>`;
  }
  function drawerHtml() {
    if (isEpicDrawer()) return epicDrawerHtml();
    if (isStoryDrawer()) return storyDrawerHtml();
    const x = task(drawer.id);
    const parent = x.story ? D.stories[x.story] : null;
    const epic = parent && parent.epic ? D.epics[parent.epic] : null;
    const d = dueOf(x);
    const cat = categoryOf(x);
    const comments = D.comments[x.id] || [];
    // 読み込んでいない前のコメントの数（「前のコメントを読む」で足す分。タブの件数にも数える）と、見本の読み込みの状態
    const older = (D.olderComments || {})[x.id] || 0;
    const commentsView = drawer.commentsView;
    const history = D.history[x.id] || [];
    // 変更の履歴の列の名前（本番は src/lib/task-history.ts の表）。作成は作ったときの値を、変更は前と後を、欄ごとの行（.history-changes）で出す
    const HIST = { title: "タイトル", points: t("points"), due: t("due"), assignee: t("assignee") };
    if (drawer.view === "loading" || drawer.view === "failed") return drawerStateHtml();
    return `
      <div class="drawer-top">
        ${x.src ? `<span class="chip">${icon(SRC[x.src.kind].icon)}${SRC[x.src.kind].label}</span>` : ""}
        ${x.src ? `<span class="source-key">${esc(x.src.key)}</span><span class="chip">取り込み元: ${esc(x.src.status)}</span>` : ""}
        <span class="drawer-tools">
          ${drawerStepButtons()}${drawerModeButtons()}
        </span>
        <button class="pill drawer-close" type="button" data-close-drawer aria-label="閉じる">${icon("x")}</button>
      </div>
      ${drawerReadOnly() ? `<div class="callout is-info">${icon("shield")}<span>終了した${t("workspace")}の${t("task")}は、読み取りだけできます</span></div>` : ""}
      ${drawerTitleHtml(x)}
      ${x.srcDone && !x.doneAt ? `<div class="callout is-ok">${icon("check")}<span>取り込み元で完了になりました。完了にするかはここで決めます。</span></div>` : ""}
      ${drawerBodyHtml(x, true)}
      <dl class="props is-compact">
        <div><dt>${t("column")}</dt><dd>${colName(x) ? `<span class="status-dot is-wrap">${esc(colName(x))}</span>` : "—"}</dd></div>
        <div><dt>${t("assignee")}</dt><dd>${drawerAssigneeHtml(x)}</dd></div>
        ${drawerDelegateeHtml(x)}
        <div><dt>${t("points")}</dt><dd>${drawerPointsHtml(x)}</dd></div>
        <div><dt>${t("due")}</dt><dd>${drawerDueHtml(x)}</dd></div>
        <div><dt>親</dt><dd>${parent ? `<span class="issue-type-title">${issueTypeIcon(storyIconType(parent))}<span>${esc(parent.title)}</span></span>${epic ? `<span class="props-note issue-type-title">${issueTypeIcon("epic")}<span>${esc(epic.title)}</span></span>` : ""}` : "なし"}</dd></div>
        <div><dt>${t("sprint")}</dt><dd>${x.sprint ? esc(sprintLabel(x.sprint)) : t("backlog")}</dd></div>
        <div><dt>リポジトリ</dt><dd>${repoPicker("drawer-repo", x.repo || null, { for: x.id })}</dd></div>
        <div><dt>${cat && cat.inherited ? t("category") : `<label for="drawer-cat">${t("category")}</label>`}</dt><dd>${cat && cat.inherited
          ? `${cat.id ? esc(D.categories[cat.id].name) : `${t("category")}なし`}<span class="props-note">親から引き継ぎ</span>`
          : categorySelect("drawer-cat", cat ? cat.id : null, drawerReadOnly())}</dd></div>
        ${x.src ? "" : `<div><dt>リンク</dt><dd>${drawerLinkHtml(x)}</dd></div>`}
        <div><dt>今日やる</dt><dd><button class="sun" type="button" data-sun="${x.id}" aria-pressed="${x.todayOn === D.today}" aria-label="今日やる: ${esc(x.title)}" aria-disabled="false">${icon("sun")}</button>${x.todayOn === D.today ? "今日やる" : ""}</dd></div>
      </dl>
      ${drawerFieldsHtml(x)}
      <div class="field">
        <span class="field-label">${icon("clip")} 添付ファイル ${filesOf(x.id).filter((f) => !f.state).length || ""}</span>
        ${attachments(x.id)}
      </div>
      ${drawerTaskDependencies(x)}
      <div class="done-bar">
        ${x.doneAt ? `<span class="done-bar-done"><span class="hanko" role="img" aria-label="${t("done")}">${icon("check")}</span><span>${t("done")} ${esc(x.doneAt)}</span><button class="link-btn" type="button" data-undo="${x.id}" aria-label="${t("done")}を戻す: ${esc(x.title)}" aria-disabled="false">戻す</button></span>`
          : `<button class="btn is-primary" type="button" data-done="${x.id}">${icon("check")}${t("complete")}</button>`}
        ${D.definitionOfDone.length ? `<div class="done-bar-dod"><h3 class="done-bar-dod-title" id="drawer-dod">${t("dod")}</h3><div class="done-bar-dod-body" tabindex="0" role="region" aria-labelledby="drawer-dod">${dodDoc()}</div></div>` : ""}
      </div>
      <div>
        <div class="tabs" role="tablist" aria-label="コメントと変更の履歴">
          <button class="tab" type="button" role="tab" id="drawer-tab-comments" aria-controls="drawer-panel-comments" data-tab="comments" aria-selected="${drawer.tab === "comments"}" tabindex="${drawer.tab === "comments" ? 0 : -1}">${commentsView === "loading" || commentsView === "failed" ? "コメント" : `コメント ${comments.filter((c) => !c.deleted).length + older}`}</button>
          <button class="tab" type="button" role="tab" id="drawer-tab-history" aria-controls="drawer-panel-history" data-tab="history" aria-selected="${drawer.tab === "history"}" tabindex="${drawer.tab === "history" ? 0 : -1}">変更の履歴</button>
        </div>
        <div role="tabpanel" id="drawer-panel-comments" aria-labelledby="drawer-tab-comments"${drawer.tab === "comments" ? "" : " hidden"}>
        <div class="thread" role="region" aria-label="コメントの一覧" tabindex="-1">
          ${commentsView === "loading" ? `<p class="field-hint">読み込んでいます</p>`
            : commentsView === "failed" ? `<div class="callout is-danger" role="alert">${icon("alert")}<span>コメントを読み込めませんでした。</span></div><div class="form-actions"><button class="btn is-sm" type="button">もう一度試す</button></div>`
            : `${commentsView === "reloadFailed" ? `<div class="form-actions"><span class="field-error" role="alert">${icon("alert")}最新のコメントを読み込めませんでした。</span><button class="btn is-sm is-quiet" type="button">もう一度試す</button></div>` : ""}
          ${older ? `<div class="form-actions"><button class="btn is-sm" type="button" data-toast="前のコメントを足しました">前のコメントを読む</button></div>` : ""}
          ${comments.map((c, i) => commentHtml(x, c, i)).join("") || `<p class="props-note">まだコメントはありません。</p>`}
          ${drawerReadOnly() ? "" : `<div class="field${drawer.errors.comment ? " is-invalid" : ""}"><label class="field-label" for="new-comment">コメントを書く</label><textarea class="textarea" id="new-comment" data-comment-new data-slash placeholder="Markdown で書けます" aria-describedby="new-comment-hint">${esc(drawer.drafts.comment ?? "")}</textarea>
            <span class="field-hint" id="new-comment-hint">Markdown で書けます。見出しは <code>#</code> が小見出しの大きさから始まります。</span>
            ${drawer.errors.comment ? `<span class="field-error" role="alert">${icon("alert")}${drawer.errors.comment}</span>` : ""}</div>
          ${attachments(`comment-new:${x.id}`, { noDrop: true })}
          <div class="composer-foot"><button class="btn is-sm is-quiet" type="button" data-pick-file="comment-new:${x.id}">${icon("clip")}ファイルを添付</button>
            <span class="field-hint">画像は貼り付けても添付できます。</span><button class="btn" type="button" data-comment-send>送る</button></div>`}`}
        </div>
        </div>
        <div class="tab-panel" role="tabpanel" id="drawer-panel-history" aria-labelledby="drawer-tab-history" tabindex="-1"${drawer.tab === "history" ? "" : " hidden"}>
        <ul class="history">${history.map((h) => `<li><span class="mono">${h[0]}</span>${avatarOf(h[1])}<span>${esc(user(h[1]).name)}</span><span class="props-note">${h[2] === "create" ? t("historyCreated") : t("historyUpdated")}</span>
          ${h[3].length ? `<ul class="history-changes">${h[3].map(([field, text]) => `<li><span class="props-note">${HIST[field]}</span>${field === "title" ? `<span class="issue-type-title">${issueTypeIcon("subtask")}<span>${esc(text)}</span></span>` : `<span>${esc(text)}</span>`}</li>`).join("")}</ul>` : ""}</li>`).join("") || `<li class="props-note">まだ変更はありません。</li>`}</ul>
        </div>
      </div>
      ${drawerReadOnly() ? "" : `<div class="form-actions">${x.src
        ? `<button class="btn is-sm is-quiet" type="button" data-toast="${t("archive")}へ移しました">${icon("archive")}${t("archive")}へ移す</button><span class="field-hint">取り込んだ${t("task")}は削除せず、${t("archive")}へ移して外します。</span>`
        // 作った人とリーダーには削除のボタンだけを出す。一般のメンバーには、ボタンの代わりに「削除できるのは作った人と${t("leader")}です。」だけを添える
        : `<button class="btn is-sm is-quiet" type="button" data-dialog="convertKind" data-convert-kind="task" data-convert-id="${x.id}">${icon("refresh")}種類を変える</button><button class="btn is-sm is-quiet is-danger" type="button" data-task-delete="${x.id}">${icon("trash")}この${t("task")}を削除する</button><span class="field-hint">${location.pathname.endsWith("/task.html") ? "確認なしですぐ消えます。" : "すぐ消えます。消した直後は、知らせの「取り消す」で戻せます。"}</span>`}</div>`}`;
  }
  // ストーリーの引き出し（本番の StoryDrawer。枠はタスクと同じ Drawer）。バックログの木のストーリーの題（a.tree-link。?story=<ID>）から開く。
  // 帯は種類の印「ストーリー」（完了なら「完了」の印）、「⋯」（親を移す、削除。削除できない人には削除を出さず、理由を本文の下に出す）、前後、開き方（横と真ん中）、閉じる。
  // 題、リンク、受け入れ基準、本文はいつも書ける欄で自動保存（タスクと同じ）。期日は選んだら保存する（区分の選択は見本では保存しない）。完了の帯は、配下の未完了のタスクが残るあいだと、
  // 親のエピックが完了しているあいだ、完了にする・取り消すを aria-disabled にして理由を添える。コメントと履歴は無い
  const storyAcText = (st) => st.acMd ?? (st.ac || []).map((a) => `- ${a}`).join("\n");
  function storyMenuHtml(st) {
    const items = [{ attr: `data-dialog="moveStory" data-story-id="${drawer.id}"`, label: "親を移す", icon: "swap" },
      ...(drawer.canDelete ? [convertItem("story", drawer.id)] : []),
      ...(drawer.canDelete ? [{ attr: `data-dialog="deleteStory" data-tree-delete-id="${drawer.id}"`, label: `この${t(st.issueType || "story")}を削除する`, icon: "trash", danger: true }] : [])];
    return drawerReadOnly() || !items.length ? "" : rowMenu(st.title, items);
  }
  function storyDueHtml(st) {
    if (drawerReadOnly()) return `<span>${st.due || "—"}</span>${dueChip(st.due, { done: Boolean(st.doneAt) })}`;
    return `<input class="input" type="date" data-drawer-due aria-label="${t("due")}" value="${st.due || ""}">
      ${st.due ? `<button class="link-btn" type="button" data-drawer-due-clear>クリア</button>` : ""}${dueChip(st.due, { done: Boolean(st.doneAt) })}`;
  }
  function storyAcHtml(st) {
    const saved = storyAcText(st), label = t("storyAcceptance");
    if (drawerReadOnly()) return `<div class="field"><span class="field-label">${label}</span><div class="doc-box${saved ? "" : " is-empty"}">${saved ? mdBody(saved.split("\n")) : "まだ書かれていません。"}</div></div>`;
    return `<div class="field"><div class="field-head"><label class="field-label" for="drawer-edit-ac">${label}</label>${saveStateHtml("ac")}</div>
      <div class="slash-wrap"><textarea class="textarea is-inline" id="drawer-edit-ac" data-drawer-input="ac" data-slash aria-describedby="drawer-edit-ac-hint" placeholder="まだ書かれていません。押して書きます">${esc(drawer.drafts.ac ?? saved)}</textarea></div>
      <span class="field-hint" id="drawer-edit-ac-hint">Markdown で書けます。行の先頭で <code>/</code> を打つと、見出しや箇条書きを入れる小窓が開きます。</span></div>`;
  }
  function storyDoneBarHtml(st, remaining) {
    const ro = drawerReadOnly(), blocked = drawer.parentFinished, ids = { blocked: "drawer-story-blocked", remaining: "drawer-story-remaining", reason: "drawer-story-reason" };
    if (st.doneAt) {
      const note = blocked && !ro ? `<span class="props-note" id="${ids.blocked}">${t("done")}した${t("epic")}の下の${t("story")}は取り消せません</span>` : "";
      const undo = ro ? "" : `<button class="link-btn" type="button" data-story-reopen aria-label="${t("done")}を取り消す: ${esc(st.title)}"${blocked ? ` aria-disabled="true" aria-describedby="${ids.blocked}"` : ` aria-disabled="false"`}>取り消す</button>`;
      return `<div class="done-bar"><span class="done-bar-done"><span class="hanko" role="img" aria-label="${t("done")}" tabindex="-1">${icon("check")}</span><span>${t("done")} ${esc(st.doneAt)}</span>${note}${undo}</span></div>`;
    }
    if (ro) return "";
    const note = blocked ? `<span class="props-note" id="${ids.blocked}">${t("done")}した${t("epic")}の下の${t("story")}は${t("done")}にできません</span>`
      : remaining ? `<span class="props-note" id="${ids.remaining}">残り ${remaining} 件の${t("task")}</span><span class="visually-hidden" id="${ids.reason}">未完了の${t("task")}が残っているあいだは${t("done")}にできません</span>` : "";
    const off = blocked || remaining > 0;
    return `<div class="done-bar">${note}<button class="btn is-primary" type="button" data-story-done aria-disabled="${off}"${off ? ` aria-describedby="${blocked ? ids.blocked : `${ids.remaining} ${ids.reason}`}"` : ""}>${icon("check")}${t("complete")}</button></div>`;
  }
  function storySubtasksHtml(st, readOnly) {
    const children = tasksWhere((x) => x.story === drawer.id);
    const open = children.filter((x) => !x.doneAt);
    const done = children.filter((x) => x.doneAt);
    const label = `${t("task")}を足す`;
    return `<section class="field" aria-labelledby="drawer-subtasks-title">
      <h3 class="section-title" id="drawer-subtasks-title">${t("task")}</h3>
      ${open.length ? `<div role="list">${open.map((x) => `<div class="entry" role="listitem"><span aria-hidden="true"></span><span class="entry-main"><span class="issue-type-title">${issueTypeIcon("subtask")}${x.issue_key ? issueKey(x) : ""}<a class="entry-title" href="#" data-task="${x.id}">${titleOf(x)}</a></span></span></div>`).join("")}</div>` : ""}
      ${done.length ? completedTasks(`drawer-${drawer.id}`, done, { title: st.title, inDrawer: true }) : ""}
      ${children.length ? "" : `<p class="props-note">${t("task")}はまだありません</p>`}
      ${readOnly || st.doneAt ? "" : draftRow("drawer-story", drawer.id, label)}
    </section>`;
  }
  function storyDrawerHtml() {
    const st = D.stories[drawer.id];
    const ro = drawerReadOnly();
    const remaining = drawer.remaining ?? tasksWhere((x) => x.story === drawer.id && !x.doneAt).length;
    const issueType = st.issueType || "story";
    const epic = st.epic ? D.epics[st.epic] : null;
    if (drawer.view === "loading" || drawer.view === "failed") return drawerStateHtml();
    return `
      <div class="drawer-top">
        <span class="chip" aria-hidden="true">${t(issueType)}</span>${st.doneAt ? `<span class="chip is-ok">${icon("check")}${t("done")}</span>` : ""}
        ${storyMenuHtml(st)}
        <span class="drawer-tools">
          ${drawerStepButtons()}${drawerModeButtons()}
        </span>
        <button class="pill drawer-close" type="button" data-close-drawer aria-label="閉じる">${icon("x")}</button>
      </div>
      ${ro ? `<div class="callout is-info">${icon("shield")}<span>終了した${t("workspace")}の${t(issueType)}は、読み取りだけできます</span></div>` : ""}
      ${drawerTitleHtml(st)}
      <dl class="props">
        <div><dt>${t("due")}</dt><dd>${storyDueHtml(st)}</dd></div>
        <div><dt>${epic || ro ? t("category") : `<label for="drawer-cat">${t("category")}</label>`}</dt><dd>${epic
          ? `${epic.cat ? esc(D.categories[epic.cat].name) : `${t("category")}なし`}<span class="props-note">親から引き継ぎ</span>`
          : categorySelect("drawer-cat", st.cat || null, ro)}</dd></div>
        <div><dt>リンク</dt><dd>${drawerLinkHtml(st)}</dd></div>
      </dl>
      ${issueType === "story" ? storyAcHtml(st) : ""}
      ${drawerBodyHtml(st)}
      ${storySubtasksHtml(st, ro)}
      ${issueType === "story" && !ro && !st.doneAt && !drawer.parentFinished && page?.current === "backlog" && window.SQTaskTemplates?.canApply() ? `<div class="form-actions"><button class="btn" type="button" data-template-apply="${esc(drawer.id)}">${t("taskTemplate")}から${t("task")}を足す</button></div>` : ""}
      ${storyDoneBarHtml(st, remaining)}
      ${!ro && !drawer.canDelete ? `<div class="form-actions"><span class="field-hint">削除できるのは作った人と${t("leader")}です。</span></div>` : ""}`;
  }
  // エピックは共通の引き出しで編集する。完了・親の移動・前後の操作は持たない。
  function epicDrawerHtml() {
    const e = D.epics[drawer.id], ro = drawerReadOnly();
    const menu = !ro && drawer.canDelete ? rowMenu(e.title, [convertItem("epic", drawer.id), { attr: `data-dialog="deleteEpic" data-tree-delete-id="${drawer.id}"`, label: `この${t("epic")}を削除する`, icon: "trash", danger: true }]) : "";
    return `<div class="drawer-top"><span class="chip" aria-hidden="true">${t("epic")}</span>${menu}
      <span class="drawer-tools">${drawerModeButtons()}</span><button class="pill drawer-close" type="button" data-close-drawer aria-label="閉じる">${icon("x")}</button></div>
      ${ro ? `<div class="callout is-info">${icon("shield")}<span>終了した${t("workspace")}の${t("epic")}は、読み取りだけできます</span></div>` : ""}
      ${drawerTitleHtml(e)}
      <dl class="props"><div><dt>${t("due")}</dt><dd>${storyDueHtml(e)}</dd></div>
        <div><dt>${ro ? t("category") : `<label for="drawer-cat">${t("category")}</label>`}</dt><dd>${categorySelect("drawer-cat", e.cat || null, ro)}</dd></div>
        <div><dt>リンク</dt><dd>${drawerLinkHtml(e)}</dd></div></dl>
      ${drawerBodyHtml(e)}
      ${!ro && !drawer.canDelete ? `<p class="field-hint">削除できるのは作った人と${t("leader")}です。</p>` : ""}
      ${location.pathname.endsWith("/epic.html") ? "" : `<a class="btn" data-epic-page="${drawer.id}" href="epic.html?epic=${encodeURIComponent(drawer.id)}">${t("epic")}の画面を開く</a>`}`;
  }
  // 引き出しの見本の状態。読み込み中と、読めなかったとき（もう一度試す）は、見出しと文だけ
  function drawerStateHtml() {
    const top = `<div class="drawer-top">${isStoryDrawer() ? `<span class="chip">${icon("check")}${t("story")}</span>` : ""}<span class="drawer-tools">${drawerStepButtons()}${drawerModeButtons()}</span><button class="pill drawer-close" type="button" data-close-drawer aria-label="閉じる">${icon("x")}</button></div>
      <${drawerTitleTag()} class="drawer-title"><span id="drawer-title">${drawerNoun()}</span></${drawerTitleTag()}>`;
    if (drawer.view === "loading") return `${top}<p class="field-hint">読み込んでいます</p>`;
    return `${top}<div class="callout is-danger" role="alert">${icon("alert")}<span>この${drawerNoun()}を読み込めませんでした。もう一度試してください。</span></div>
      <div class="form-actions"><button class="btn" type="button">もう一度試す</button></div>`;
  }
  // 引き出しを開いたまま、別のタスクのリンク（アシスタントの答えの参照など）から開くときも、書きかけがあれば移る前に確かめる。
  // before は開くと決まったときに先に行うこと（パレットを閉じる）。「書き続ける」なら行わない
  // 書きかけがあるまま同じタスクのリンクを押したときは、開き直さずに書きかけを残し、コメントのタブと閉じるボタンへ戻す
  function openDrawer(id, opener, force = false, before = null, kind = "task") {
    if (!force && drawer.id && drawerHasDraft()) {
      if (drawer.id !== id || drawer.kind !== kind) { askDiscardDraft({ kind: "open", id, opener, before, drawerKind: kind }); return; }
      before?.();
      if (!isTreeDrawer() && drawer.tab !== "comments") setDrawerTab("comments");
      document.querySelector("#drawer [data-close-drawer]")?.focus();
      return;
    }
    before?.();
    if (kind === "task" && !location.pathname.endsWith("/task.html") && (drawer.mode === "page" || drawer.mode === "tab")) {
      const url = `task.html?task=${encodeURIComponent(id)}`;
      if (drawer.mode === "tab") window.open(url, "_blank", "noopener,noreferrer");
      else { sessionStorage.setItem("sq-design-task-return", location.href); location.href = url; }
      return;
    }

    resetDrawerFor(id, opener, kind);
    if (kind === "epic") {
      const url = new URL(location.href); url.searchParams.delete("task"); url.searchParams.delete("story"); url.searchParams.set("epic_id", id); history.replaceState(null, "", url);
    } else {
      const url = new URL(location.href); url.searchParams.delete("epic_id"); history.replaceState(null, "", url);
    }
    renderDrawer();
    document.querySelector("#drawer [data-close-drawer]")?.focus();
  }
  // 別のタスクを開く（前後へ移るときも）ために、引き出しの状態を初めに戻し、前のタスクの中身（欄を含む子要素すべて）を外す。
  // renderDrawer は描き直す前に欄の値を写すので、中身を残すと前の書きかけが開いた先に戻る
  // keep は前後へ移るとき。見本の状態（削除できない人）を、移った先にも持ち越す
  function resetDrawerFor(id, opener, kind = "task", keep = false) {
    if (!keep) drawer.canDelete = true;
    drawer.view = kind === "epic" && opener instanceof HTMLElement && opener.dataset.epicReadonly === "true" ? "readonly" : null;
    if (kind === "epic" && opener instanceof HTMLElement) drawer.canDelete = opener.dataset.epicCanDelete !== "false";
    drawer.kind = kind; drawer.id = id; drawer.tab = "comments"; drawer.opener = opener || null; drawer.errors = {}; drawer.drafts = {}; drawer.commentEditing = null;
    document.getElementById("drawer")?.replaceChildren();
  }
  // 直している欄の今の入力。再描画しても書きかけを残すため、描き直す前に写す
  function captureDrafts() {
    document.querySelectorAll("#drawer [data-drawer-input]").forEach((input) => { drawer.drafts[input.dataset.drawerInput] = input.value; });
    const subtask = document.getElementById(`draft-drawer-story-${drawer.id}`);
    if (subtask) drawer.drafts.subtask = subtask.value;
    const fresh = document.querySelector("#drawer [data-comment-new]"), edit = document.querySelector("#drawer [data-comment-input]");
    if (fresh) drawer.drafts.comment = fresh.value;
    if (edit) drawer.drafts.commentEdit = edit.value;
  }
  // 書きかけ: 直している途中で、入力が保存した値と違う欄（保存と同じく前後の空白は除いて比べる）
  const drawerItem = () => (isEpicDrawer() ? D.epics[drawer.id] : isStoryDrawer() ? D.stories[drawer.id] : task(drawer.id));
  function drawerHasDraft() {
    const x = drawerItem();
    if (!x) return false;
    captureDrafts();
    const saved = { title: x.title, link: x.link || "", body: (x.body || []).join("\n"), ...(isStoryDrawer() ? { ac: storyAcText(x) } : isEpicDrawer() ? {} : { fields: fieldsText(x) }) };
    // コメントは、新しいコメントの欄に文字があるときと、直している途中で直す前の本文と違うとき
    const editingComment = drawer.commentEditing !== null ? (D.comments[x.id] || [])[drawer.commentEditing] : null;
    if ((drawer.drafts.comment ?? "").trim() !== "") return true;
    if ((drawer.drafts.subtask ?? "").trim() !== "") return true;
    if (editingComment && (drawer.drafts.commentEdit ?? editingComment.body).trim() !== editingComment.body.trim()) return true;
    return Object.keys(saved).some((name) => (drawer.drafts[name] ?? saved[name]).trim() !== saved[name].trim());
  }
  // 書きかけがあるときは、捨てるかをダイアログで確かめる。force は捨てると決めた後
  function closeDrawer(force = false) {
    // 形を替える確認で「書き続ける」を選んだ後に、閉じる操作の確認へ前の形の指定を持ち越さない
    if (!force && drawerHasDraft()) { askDiscardDraft(null); return; }
    if (location.pathname.endsWith("/task.html")) {
      const back = sessionStorage.getItem("sq-design-task-return"); sessionStorage.removeItem("sq-design-task-return");
      location.href = back || "backlog.html"; return;
    }
    if (isEpicDrawer()) {
      const url = new URL(location.href); url.searchParams.delete("epic_id"); history.replaceState(null, "", url);
    }
    drawer.id = null; drawer.errors = {}; drawer.drafts = {}; drawer.commentEditing = null;
    renderDrawer();
    const back = drawer.opener instanceof HTMLElement ? drawer.opener : drawer.opener && document.querySelector(`[${isEpicDrawer() ? "data-epic-id" : isStoryDrawer() ? "data-story" : "data-task"}="${drawer.opener}"]`);
    if (back?.isConnected) back.focus();
    else if (isEpicDrawer()) {
      const target = drawer.opener instanceof HTMLElement ? document.querySelector(`[data-epic-id="${drawer.opener.dataset.epicId}"]`) : document.querySelector("#content h1");
      if (target) { target.tabIndex = -1; target.focus(); }
    }
  }
  // ---- 自動保存。タイトル、リンク、本文、決まった欄 ----
  const fieldsText = (x) => (x.fieldsEmpty ? "" : (x.fields ?? (x.story ? D.stories[x.story].ac.slice(0, 2) : ["結果を確かめる手順が書かれている"]).map((a) => `- ${a}`).join("\n")));
  const savedFieldValue = (x, name) => name === "title" ? x.title : name === "link" ? x.link || "" : name === "body" ? (x.body || []).join("\n") : name === "ac" ? storyAcText(x) : fieldsText(x);
  const saveTimers = {};
  const SAVE_WAIT = 1500;
  function showSaveState(name, state) {
    const el = document.querySelector(`#drawer [data-save-state="${name}"]`);
    if (!el) return;
    el.className = `save-state${state ? ` is-${state}` : ""}`;
    el.innerHTML = state ? `${icon(state === "saved" ? "check" : "alert")}${SAVE_TEXT[state]}` : "";
  }
  function showDrawerError(name, message) {
    const el = document.querySelector(`#drawer [data-drawer-error="${name}"]`);
    if (message) drawer.errors[name] = message; else delete drawer.errors[name];
    if (!el) return;
    el.hidden = !message;
    el.innerHTML = message ? `${icon("alert")}${message}` : "";
    const input = document.querySelector(`#drawer [data-drawer-input="${name}"]`);
    if (input) {
      // 既にあるヒントへの結び付けは残し、誤りの id だけを足し引きする
      el.id = el.id || `drawer-edit-${name}-error`;
      const ids = (input.getAttribute("aria-describedby") || "").split(/\s+/).filter((v) => v && v !== el.id);
      if (message) { ids.push(el.id); input.setAttribute("aria-invalid", "true"); } else input.removeAttribute("aria-invalid");
      if (ids.length) input.setAttribute("aria-describedby", ids.join(" ")); else input.removeAttribute("aria-describedby");
    }
    el.closest(".field")?.classList.toggle("is-invalid", Boolean(message));
  }
  // 画面の本体だけを描き直す（引き出しと、書いている欄のフォーカスは残す）
  function redrawContent() {
    if (!page) return;
    const drafts = [...document.querySelectorAll("input[data-draft]")].filter((i) => i.value).map((i) => [i.id, i.value]);
    restoreMobilePageTools();
    document.getElementById("content").innerHTML = page.render();
    syncMobilePageTools();
    drafts.forEach(([id, value]) => { const el = document.getElementById(id); if (el) el.value = value; });
  }
  // 保存した欄に応じて、引き出しの見出しとリンクの「開く」だけを差し替える（書いている欄は作り直さない）
  function refreshDrawerView(x, name) {
    const root = document.getElementById("drawer");
    if (!root) return;
    if (name === "title") root.querySelectorAll("#drawer-title").forEach((el) => (el.textContent = x.title));
    if (name === "link") {
      const field = root.querySelector('[data-drawer-input="link"]')?.closest(".field");
      field?.parentElement.querySelectorAll("a[data-drawer-open]").forEach((a) => a.remove());
      if (x.link && field) field.insertAdjacentHTML("afterend", `<a class="btn is-sm" data-drawer-open href="${esc(x.link)}" target="_blank" rel="noopener noreferrer" aria-label="リンクを新しいタブで開く">開く</a>`);
    }
  }
  function commitDrawerField(name) {
    clearTimeout(saveTimers[name]);
    const x = drawerItem(), input = document.querySelector(`#drawer [data-drawer-input="${name}"]`);
    if (!x || !input) return;
    const value = input.value.trim();
    if (value === savedFieldValue(x, name).trim() && !drawer.errors[name]) return;
    if (name === "title") {
      if (!value) { showDrawerError("title", "タイトルは空にできません"); showSaveState(name, "failed"); return; }
      x.title = value;
    } else if (name === "link") {
      // リンクは http と https の URL だけ（本番の判定と同じ）。断ったら、欄の下に理由を出して、入力を残す
      if (value && !/^https?:\/\/\S+$/i.test(value)) { showDrawerError("link", "http か https で始まる URL を入れてください"); showSaveState(name, "failed"); return; }
      x.link = value || null;
    } else if (name === "body") x.body = value ? value.split("\n") : null;
    else if (name === "ac") { x.acMd = value; x.ac = value.split("\n").map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean); }
    else { x.fields = value; x.fieldsEmpty = !value; }
    showDrawerError(name, "");
    delete drawer.drafts[name];
    showSaveState(name, "saved");
    refreshDrawerView(x, name);
    redrawContent();
  }
  // 書きかけを保存した値に戻す（Esc）。戻したら true
  function revertDrawerField(input) {
    const x = drawerItem(), name = input.dataset.drawerInput;
    if (!x) return false;
    const saved = savedFieldValue(x, name);
    if (input.value.trim() === saved.trim() && !drawer.errors[name]) return false;
    clearTimeout(saveTimers[name]);
    input.value = saved; delete drawer.drafts[name];
    showDrawerError(name, ""); showSaveState(name, "");
    return true;
  }
  document.addEventListener("input", (ev) => {
    const input = ev.target.closest && ev.target.closest("#drawer [data-drawer-input]");
    if (!input || !drawer.id) return;
    const name = input.dataset.drawerInput;
    showSaveState(name, "");
    clearTimeout(saveTimers[name]);
    if (ev.isComposing) return;
    saveTimers[name] = setTimeout(() => commitDrawerField(name), SAVE_WAIT);
  });
  // 変換が終わったら、待ちを張り直す（変換前のかなのまま保存しない）
  document.addEventListener("compositionend", (ev) => {
    const input = ev.target.closest && ev.target.closest("#drawer [data-drawer-input]");
    if (!input || !drawer.id) return;
    const name = input.dataset.drawerInput;
    clearTimeout(saveTimers[name]);
    saveTimers[name] = setTimeout(() => commitDrawerField(name), SAVE_WAIT);
  });
  document.addEventListener("focusout", (ev) => {
    const input = ev.target.closest && ev.target.closest("#drawer [data-drawer-input]");
    if (input && drawer.id) commitDrawerField(input.dataset.drawerInput);
  });
  // ポイントと期日は、選んだら保存する（保存のボタンは無い）
  document.addEventListener("change", (ev) => {
    if (ev.target.id === "drawer-cat" && isEpicDrawer() && drawer.id && !drawerReadOnly()) {
      drawerItem().cat = ev.target.value || null;
      redrawContent(); toast(`${icon("check")}保存しました`); return;
    }
    if (ev.target.name === "d-del") { const b = document.querySelector("[data-delete-needs-choice]"); b?.setAttribute("aria-disabled", "false"); b?.removeAttribute("aria-describedby"); }
    const el = ev.target.closest && ev.target.closest("[data-drawer-pts], [data-drawer-due]");
    if (!el || !drawer.id) return;
    const x = drawerItem();
    if (el.matches("[data-drawer-pts]")) x.pts = el.value === "" ? null : Number(el.value);
    else x.due = el.value || null;
    redrawAll(); toast(`${icon("check")}保存しました`);
  });
  function applyDrawerSize(el) {
    const isPage = location.pathname.endsWith("/task.html");
    el.classList.toggle("is-center", !isPage && shownDrawerMode() === "center");
    el.classList.toggle("is-page", isPage);
    el.setAttribute("role", isPage ? "region" : "dialog");
    if (isPage) el.removeAttribute("aria-modal"); else el.setAttribute("aria-modal", "true");
  }
  // タブの切り替えは、タブの選択と中身の表示だけを替える。引き出し全体は作り直さないので、コメント欄の書きかけもカーソルも残る
  function setDrawerTab(tab) {
    drawer.tab = tab;
    const root = document.getElementById("drawer");
    if (!root || !root.querySelector('[role="tab"]')) renderDrawer();
    else {
      root.querySelectorAll('[role="tab"]').forEach((b) => { const on = b.dataset.tab === tab; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; });
      root.querySelectorAll('[role="tabpanel"]').forEach((panel) => { panel.hidden = panel.id !== `drawer-panel-${tab}`; });
    }
    document.querySelector(`#drawer [data-tab="${tab}"]`)?.focus();
  }
  function renderDrawer() {
    const el = document.getElementById("drawer"), scrim = document.getElementById("scrim");
    if (!el) return;
    el.classList.add("is-motion"); scrim.classList.add("is-motion");
    applyDrawerSize(el);
    if (drawer.id) {
      captureDrafts();
      el.innerHTML = drawerHtml();
      const subtask = document.getElementById(`draft-drawer-story-${drawer.id}`);
      if (subtask) subtask.value = drawer.drafts.subtask ?? "";
      el.hidden = false;
      scrim.hidden = location.pathname.endsWith("/task.html");
    }
    else { el.innerHTML = ""; el.hidden = true; scrim.hidden = true; }
    const ctx = document.querySelector("#assist-panel .assist-context");
    if (ctx) ctx.outerHTML = assistCtx();
  }

  // ---- ダイアログ ----
  // html は中身。閉じる操作は data-close-dialog。開いた元の要素にフォーカスを戻す
  let dialogOpener = null;
  // 値を二度と出せないダイアログ（API トークンの発行直後）は、Esc と背景では閉じず、「閉じる」と × だけで閉じる（本番の Dialog の outsideDismiss={false}）
  let dialogOnlyButtons = false;
  let planSubmitting = false;
  function openDialog(title, body, foot, onlyButtons = false) {
    dialogOnlyButtons = onlyButtons;
    dialogOpener = document.activeElement;
    const el = document.getElementById("dialog");
    el.classList.add("is-motion");
    el.innerHTML = `<div class="dialog-sheet" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <div class="dialog-head"><h2 class="dialog-title" id="dialog-title">${title}</h2>
        <button class="pill" type="button" data-close-dialog aria-label="閉じる">${icon("x")}</button></div>
      <div class="dialog-body">${body}</div>
      ${foot ? `<div class="dialog-foot">${foot}</div>` : ""}</div>`;
    el.hidden = false;
    (el.querySelector("input, textarea, select, .btn.is-primary") || el.querySelector("[data-close-dialog]")).focus();
  }
  function closeDialog() {
    if (planSubmitting) return false;
    const el = document.getElementById("dialog");
    if (!el || el.hidden) return false;
    el.hidden = true; el.innerHTML = ""; dialogOnlyButtons = false; pendingDrawer = null;
    if (dialogOpener && dialogOpener.focus) dialogOpener.focus();
    return true;
  }
  // 短い知らせ。数秒で消える。操作の付いたものは、押す間があるよう長く出す（lifetime）
  // html は先頭のアイコンと文。本番（ToastRegion.svelte）と同じく、文は <span> で包む。
  // action（ボタンの文字）を渡すと文の後ろに操作のボタンを付け、10 秒出す。onAction はそのボタンを押したときの動き（元に戻すなど）。ポインターかフォーカスがある間は数えるのを止め、外れてから数え直す
  function toast(html, action, onAction) {
    const el = document.getElementById("toasts");
    if (!el) return;
    const [, mark = "", text = ""] = /^(<svg[\s\S]*?<\/svg>)?([\s\S]*)$/.exec(html) || [];
    const item = document.createElement("div");
    // 失敗（アイコン alert）は、左に危険の色の縦線を付け、理由を読み切れるよう 8 秒出す（本番の toast.svelte.ts の isFailureToast と同じ）
    const failure = mark.includes('href="#i-alert"');
    item.className = failure ? "toast is-failure" : "toast"; item.setAttribute("role", "status");
    item.innerHTML = `${mark}<span>${text}</span>${action ? `<button class="toast-action" type="button" data-toast-dismiss>${esc(action)}</button>` : ""}`;
    el.append(item);
    const lifetime = action ? 10000 : failure ? 8000 : 4000;
    // 消えるときは、出るのと同じ下へ opacity で抜けてから外す（動きを減らす設定では CSS が transition を止めるので、すぐ外れる）
    const leave = () => {
      if (item.classList.contains("is-leaving")) return;
      item.classList.add("is-leaving");
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      setTimeout(() => item.remove(), still ? 0 : 120);
    };
    let timer = setTimeout(leave, lifetime);
    if (!action) return;
    // 操作のボタンは、押したら onAction を行ってから、知らせを消す（消すのは data-toast-dismiss の受け口）
    if (onAction) item.querySelector(".toast-action").addEventListener("click", onAction, { once: true });
    const pause = () => clearTimeout(timer);
    const resume = () => { clearTimeout(timer); timer = setTimeout(leave, lifetime); };
    item.addEventListener("mouseenter", pause); item.addEventListener("focusin", pause);
    item.addEventListener("mouseleave", resume); item.addEventListener("focusout", resume);
  }
  // ---- 行の「⋯」とチップの一覧 ----
  // ガントの起票欄の期日は同じ外観を使い、日付入力のキーと開閉は専用の処理で扱う。
  const rowMenuList = ".row-menu-list:not([data-gantt-insert-due-panel])";
  // 開いているメニューを閉じる。keep は今押した開閉のボタン（同じ押下で下で切り替える）。target が項目なら、元のボタンにフォーカスを戻す
  function closeRowMenus(keep, target) {
    document.querySelectorAll(`${rowMenuList}:not([hidden])`).forEach((list) => {
      const toggle = list.parentElement.querySelector("[data-row-menu]");
      if (toggle === keep) return;
      list.hidden = true; toggle.setAttribute("aria-expanded", "false");
      if (target && list.contains(target)) toggle.focus();
    });
  }
  const visibleItems = (list) => [...list.querySelectorAll('[role^="menuitem"]')].filter((b) => !b.closest("li").hidden);
  // 一覧は position: fixed で、押したボタンの右端に合わせて下に開く。画面の下に収まらなければ上に開き、左右は画面の中に収める
  // （盤面の overflow に切られず、狭い幅でも潰れない）。幅の変化では閉じ、スクロールでは置き直す
  function placeRowMenu(toggle, list) {
    list.style.maxHeight = `${innerHeight - 16}px`; list.style.overflowY = "auto";
    const r = toggle.getBoundingClientRect(), w = list.offsetWidth, h = list.offsetHeight, gap = 4;
    const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
    const top = r.bottom + gap + h <= innerHeight ? r.bottom + gap : Math.max(8, r.top - gap - h);
    list.style.left = `${left}px`; list.style.top = `${top}px`;
  }
  function toggleRowMenu(toggle) {
    const list = toggle.parentElement.querySelector(".row-menu-list");
    const open = list.hidden;
    list.hidden = !open; toggle.setAttribute("aria-expanded", String(open));
    if (open) { placeRowMenu(toggle, list); (list.querySelector("[data-chip-search]") || visibleItems(list)[0])?.focus(); }
  }
  const closeAllRowMenus = () => closeRowMenus(null, null);
  addEventListener("resize", closeAllRowMenus);
  // スクロールでは閉じず、開いているメニューを押したボタンに合わせて置き直す
  addEventListener("scroll", (ev) => {
    if (ev.target.closest?.(rowMenuList)) return;
    document.querySelectorAll(`${rowMenuList}:not([hidden])`).forEach((list) => placeRowMenu(list.parentElement.querySelector("[data-row-menu]"), list));
  }, true);
  // メニューの中のキー。上下で項目を移り、Esc で閉じて元のボタンへ戻る。Tab は閉じてから普通に移る
  function rowMenuKey(ev) {
    const list = ev.target.closest && ev.target.closest(rowMenuList);
    const toggle = ev.target.closest && ev.target.closest("[data-row-menu][aria-expanded='true']");
    if (!list && !toggle) {
      const closed = ev.key === "ArrowDown" && ev.target.matches && ev.target.matches("[data-row-menu][aria-expanded='false']");
      if (closed) { ev.preventDefault(); toggleRowMenu(ev.target); return true; }
      return false;
    }
    const menu = (list || toggle.parentElement.querySelector(".row-menu-list"));
    const button = menu.parentElement.querySelector("[data-row-menu]");
    if (ev.key === "Escape") { ev.stopPropagation(); menu.hidden = true; button.setAttribute("aria-expanded", "false"); button.focus(); return true; }
    if (ev.key === "Tab") { menu.hidden = true; button.setAttribute("aria-expanded", "false"); if (list) button.focus(); return false; }
    if (!list || !["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return false;
    // 絞り込みの欄の Home と End は、文字の位置を動かす
    if (ev.target.matches("[data-chip-search]") && (ev.key === "Home" || ev.key === "End")) return false;
    // 絞り込みの欄の ↑ は、欄の上に候補が無いので何もしない（本番の AttrChip と同じ）
    if (ev.target.matches("[data-chip-search]") && ev.key === "ArrowUp") { ev.preventDefault(); return true; }
    const items = visibleItems(list);
    // 絞り込みで候補が無いときは、移る先が無い（本番の AttrChip と同じく何もしない）
    if (items.length === 0) { ev.preventDefault(); return true; }
    const at = items.indexOf(ev.target);
    // 絞り込みの窓では、先頭の項目の ↑ で欄へ戻る（本番の AttrChip の searchable と同じ）
    const search = list.querySelector("[data-chip-search]");
    if (search && at === 0 && ev.key === "ArrowUp") { ev.preventDefault(); search.focus(); return true; }
    const next = ev.key === "Home" ? 0 : ev.key === "End" ? items.length - 1 : (at + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    ev.preventDefault(); items[next].focus(); return true;
  }

  // ---- 消す操作。タスクはすぐ消して、知らせの「取り消す」で戻す ----
  // 取り消しは、各タスクが最初に持っていた位置（_pos）で戻す。どの順に消してもどの順に取り消しても、元の並びになる
  function deleteTaskWithUndo(id) {
    const at = D.tasks.findIndex((y) => y.id === id);
    if (at < 0) return;
    let next = Math.max(-1, ...D.tasks.map((y) => (y._pos == null ? -1 : y._pos))) + 1;
    D.tasks.forEach((y) => { if (y._pos == null) y._pos = next++; });
    // 消した行の、画面に出ている「⋯」の並びの中での位置を覚える（消えた行の代わりに、同じ位置の行へフォーカスを置く）
    const menuSel = ".entry .row-menu-btn, .card .row-menu-btn";
    const shown = [...document.querySelectorAll(menuSel)].findIndex((b) => b.dataset.menuFor === id);
    const [x] = D.tasks.splice(at, 1);
    if (drawer.id === id) closeDrawer(true);
    redrawAll();
    // 行が消えるとフォーカスは body に落ちるので、同じ位置（末尾なら最後）の行の「⋯」へ戻す
    const menus = document.querySelectorAll(menuSel);
    if (shown >= 0 && menus.length) menus[Math.min(shown, menus.length - 1)].focus();
    toast(`${icon("check")}${t("task")}を削除しました`, "取り消す", () => {
      const pos = D.tasks.findIndex((y) => y._pos > x._pos);
      D.tasks.splice(pos < 0 ? D.tasks.length : pos, 0, x);
      redrawAll();
    });
  }

  // ---- 空の行 ----
  // 足した行・区分を移った行の目印。描き直した後の行にだけ付け、
  // animationend が来ない reduced-motion のときは付けない。
  function flashRow(row) {
    if (!row || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    row.classList.remove("is-dropped");
    void row.offsetWidth;
    row.classList.add("is-dropped");
    const finish = (event) => {
      if (event.target !== row || event.animationName !== "drop-flash") return;
      row.classList.remove("is-dropped");
      row.removeEventListener("animationend", finish);
    };
    row.addEventListener("animationend", finish);
  }
  let draftSeq = 0;
  // 種類を替えると、欄の案内文と読み上げの名前だけが替わり、題の書きかけは残る
  function updateDraftTitle(input, label, fallback, kind) {
    const story = kind === "story";
    const hint = document.getElementById(`${input.id}-hint`);
    input.placeholder = draftTitlePlaceholder(input.dataset.draft.split(":")[1], kind, fallback);
    document.querySelector(`label[for="${input.id}"]`).textContent = label;
    hint.hidden = !story;
    if (story) input.setAttribute("aria-describedby", hint.id);
    else input.removeAttribute("aria-describedby");
  }
  document.addEventListener("change", (ev) => {
    if (ev.target.matches?.("[data-epic-issue-type]")) {
      const input = ev.target.closest("[data-draft-row]").querySelector("input[data-draft]");
      const label = `${t(ev.target.value)}を足す: ${ev.target.dataset.epicTitle}`;
      updateDraftTitle(input, label, `${label}（題を打って Enter）`, ev.target.value);
      return;
    }
    const radio = ev.target.matches && ev.target.matches("[data-draft-kind]") ? ev.target : null;
    if (!radio) return;
    draftKind = radio.value;
    const input = radio.closest("[data-draft-row]").querySelector("input[data-draft]");
    const label = `${t(draftKind)}を足す`;
    updateDraftTitle(input, label, `${label}（題を打って Enter）`, draftKind);
  });
  // 題を打って Enter で足す。見本の中だけで持ち、足したら同じ欄に戻って続けて打てる
  function createFromDraft(input) {
    const title = input.value.trim();
    if (!title) return;
    let [kind, key] = input.dataset.draft.split(":");
    // 木の末尾の、種類を選べる行は、選んだ種類の親のない項目を作る
    const issueType = kind === "kind"
      ? (draftKind === "bug" || draftKind === "issueTask" ? draftKind : "story")
      : (input.closest("[data-draft-row]").querySelector("[data-epic-issue-type]")?.value || "story");
    if (kind === "kind") { kind = draftKind === "epic" ? "new-epic" : draftKind === "task" ? "root" : "new-story"; key = "root"; }
    // エピックとストーリーも題だけで作り、同じ空の行へ戻る
    if (kind === "new-epic" || kind === "new-story") {
      const id = `sample-${++draftSeq}`;
      if (kind === "new-epic") D.epics[id] = { title, cat: null, body: null, due: null, link: null, requester: D.me };
      else D.stories[id] = { title, issueType, epic: key === "root" ? null : key, cat: null, ac: [], body: null, due: null, link: null };
      input.value = "";
      redrawAll();
      document.getElementById(input.id)?.focus();
      toast(`${icon("check")}${t(kind === "new-epic" ? "epic" : issueType)}を足しました: ${esc(title)}`);
      return;
    }
    // ボードの列では、作る前に選んだ担当と期日を付け、選択を空に戻す（#1501）
    const choice = kind === "col" ? draftChoices[key] || {} : {};
    if (kind === "col") delete draftChoices[key];
    const x = { id: `n${++draftSeq}`, ws: "wa", title, story: kind === "drawer-story" ? key : null, sprint: kind === "col" ? "sp14" : null, col: kind === "col" ? key : null, who: choice.who || null, due: choice.due || null, pts: null, creator: D.me, fieldsEmpty: true, drafted: kind === "drawer-story" };
    D.tasks.push(x);
    // redraw() は値のある空の行を控えて戻すので、足した題が戻らないよう、描き直す前にこの欄だけ空にする
    input.value = "";
    redrawAll();
    flashRow(document.querySelector(`#content [data-task="${x.id}"]`)?.closest(".entry, .card"));
    document.getElementById(input.id)?.focus();
    toast(`${icon("check")}${t("task")}を足しました: ${esc(title)}`);
  }
  // 空の行のキー。変換中の Enter（isComposing か keyCode 229）では作らない。Esc は書きかけを消して離れる
  function draftKey(ev) {
    const input = ev.target.matches && ev.target.matches("input[data-draft]") ? ev.target : null;
    if (!input) return false;
    if (ev.key === "Enter") { if (ev.isComposing || ev.keyCode === 229) return true; ev.preventDefault(); createFromDraft(input); return true; }
    if (ev.key === "Escape") {
      if (ev.isComposing || ev.keyCode === 229) return true;
      ev.stopPropagation(); input.value = "";
      // ボードの列では、選んだ担当と期日も捨てる
      const [kind, key] = input.dataset.draft.split(":");
      if (kind === "col" && draftChoices[key]) { delete draftChoices[key]; redrawAll(); document.getElementById(input.id)?.focus(); }
      return true;
    }
    return false;
  }

  // ---- 「/」の小窓と入力の補助（本文の欄） ----
  const SLASH_ITEMS = [
    ["見出し", "# ", "h1"], ["小見出し", "## ", "h2"], ["箇条書き", "- ", "list"], ["番号付きの一覧", "1. ", "ol"],
    ["チェックリスト", "- [ ] ", "todo"], ["引用", "> ", "quote"], ["コードブロック", "```\n\n```", "code"], ["区切り線", "---\n", "rule"],
  ];
  const slash = { ta: null, items: [], at: 0, from: 0, query: "" };
  function slashQuery(ta) {
    if (ta.selectionStart !== ta.selectionEnd) return null;
    const pos = ta.selectionStart, lineStart = ta.value.lastIndexOf("\n", pos - 1) + 1;
    const m = /^\/(\S*)$/.exec(ta.value.slice(lineStart, pos));
    return m ? { query: m[1], from: lineStart } : null;
  }
  function slashMenuEl(ta) {
    let menu = ta.parentElement.querySelector(".slash-menu");
    if (!menu) {
      ta.parentElement.classList.add("slash-wrap");
      menu = document.createElement("ul");
      menu.className = "slash-menu"; menu.id = `slash-${ta.id || "menu"}`; menu.setAttribute("role", "listbox"); menu.setAttribute("aria-label", "Markdown を入れる"); menu.hidden = true;
      ta.parentElement.append(menu);
      // 候補の数と選んでいる項目は、常に置く読み上げの領域で伝える（textarea には combobox の role を付けない）
      const status = document.createElement("div");
      status.className = "visually-hidden"; status.setAttribute("role", "status"); status.dataset.slashStatus = "";
      ta.parentElement.append(status);
    }
    return menu;
  }
  function closeSlash() {
    if (!slash.ta) return false;
    const menu = slash.ta.parentElement.querySelector(".slash-menu"), was = menu && !menu.hidden;
    if (menu) menu.hidden = true;
    slash.at = 0;
    const status = slash.ta.parentElement.querySelector("[data-slash-status]");
    if (status) status.textContent = "";
    slash.ta = null;
    return Boolean(was);
  }
  function renderSlash() {
    const ta = slash.ta, menu = slashMenuEl(ta);
    menu.innerHTML = slash.items.map(([label, , key], i) => `<li class="slash-item" role="option" id="${menu.id}-${key}" aria-selected="${i === slash.at}" data-slash-pick="${i}"><span>${label}</span><small>${esc(SLASH_ITEMS.find((s) => s[2] === key)[1].trim() || "")}</small></li>`).join("");
    menu.hidden = false;
    const status = ta.parentElement.querySelector("[data-slash-status]");
    if (status) status.textContent = `候補 ${slash.items.length} 件。選んでいる項目: ${slash.items[slash.at][0]}。上下の矢印で選び、Enter で入れます`;
  }
  function updateSlash(ta) {
    const q = slashQuery(ta);
    const items = q ? SLASH_ITEMS.filter(([label, , key]) => label.includes(q.query) || key.startsWith(q.query.toLowerCase())) : [];
    if (!q || !items.length) { closeSlash(); return; }
    if (slash.ta && slash.ta !== ta) closeSlash();
    // 開き直しと、絞り込みの文字が変わったときは、先頭を選ぶ
    if (!slash.ta || slash.query !== q.query) slash.at = 0;
    slash.ta = ta; slash.items = items; slash.from = q.from; slash.query = q.query; slash.at = Math.min(slash.at, items.length - 1);
    renderSlash();
  }
  function pickSlash(i) {
    const ta = slash.ta, item = slash.items[i];
    if (!ta || !item) return;
    // キャレットを動かした後は、今の行から取り直す。「/」の行でなくなっていれば入れずに閉じる
    const q = slashQuery(ta);
    if (!q) { closeSlash(); return; }
    slash.from = q.from;
    ta.setRangeText(item[1], slash.from, ta.selectionStart, "end");
    // コードブロックは、囲みの間にカーソルを置く
    if (item[2] === "code") ta.setSelectionRange(slash.from + 4, slash.from + 4);
    closeSlash(); ta.focus();
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  // 「/」の小窓のキー。上下で選び、Enter か Tab で入れ、Esc で閉じる（変換中は何もしない）
  function slashKey(ev) {
    if (!slash.ta || ev.target !== slash.ta || ev.isComposing || ev.keyCode === 229) return false;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); slash.at = (slash.at + (ev.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length; renderSlash(); return true; }
    if (ev.key === "Enter") {
      // キャレットを「/」の行から離していたら、小窓を閉じて普通の Enter（改行）に任せる
      if (!slashQuery(slash.ta)) { closeSlash(); return false; }
      ev.preventDefault(); pickSlash(slash.at); return true;
    }
    if (ev.key === "Escape") { ev.stopPropagation(); closeSlash(); return true; }
    return false;
  }
  // 入力の補助: 一覧の行で Enter を押すと、次の行にも同じ印を付ける。印だけの行で押すと、印を消して一覧を抜ける
  function continueList(ta) {
    const pos = ta.selectionStart;
    if (pos !== ta.selectionEnd) return false;
    // キャレットの後ろに文字があるときは、普通の改行に任せる
    if (ta.value[pos] !== undefined && ta.value[pos] !== "\n") return false;
    const lineStart = ta.value.lastIndexOf("\n", pos - 1) + 1;
    const m = /^(\s*)(- \[[ x]\] |[-*] |\d+\. |> )(.*)$/.exec(ta.value.slice(lineStart, pos));
    if (!m) return false;
    if (m[3] === "") ta.setRangeText("", lineStart, pos, "end");
    else {
      const mark = /^\d+\. $/.test(m[2]) ? `${parseInt(m[2], 10) + 1}. ` : /^- \[[ x]\] $/.test(m[2]) ? "- [ ] " : m[2];
      ta.setRangeText(`\n${m[1]}${mark}`, pos, pos, "end");
    }
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  document.addEventListener("input", (ev) => { if (ev.target.matches && ev.target.matches("textarea[data-slash]") && !ev.isComposing) updateSlash(ev.target); });
  document.addEventListener("click", (ev) => {
    const pick = ev.target.closest && ev.target.closest("[data-slash-pick]");
    if (pick) { ev.preventDefault(); pickSlash(Number(pick.dataset.slashPick)); return; }
    if (slash.ta && !ev.target.closest(".slash-wrap")) closeSlash();
  });
  document.addEventListener("focusout", (ev) => { if (slash.ta && ev.target === slash.ta && !(ev.relatedTarget && ev.relatedTarget.closest && ev.relatedTarget.closest(".slash-menu"))) closeSlash(); });
  // 小窓の項目を押す間に欄がフォーカスを失わないよう、押した瞬間の移りを止める
  document.addEventListener("mousedown", (ev) => { if (ev.target.closest && ev.target.closest(".slash-menu")) ev.preventDefault(); });

  // 月の積載量の小さなセル。cell = [基準, 作業量, 未見積もり] か "unset" か null（計画なし）
  function miniCap(cell) {
    if (cell === null) return `<span class="mini-cap is-none">計画なし</span>`;
    if (cell === "unset") return `<span class="mini-cap is-none">配分未設定</span>`;
    const [base, work, none] = cell;
    const hi = base * 1.125, lo = base * 0.875;
    const key = work > hi ? "is-over" : work < lo ? (none ? "is-unknown" : "is-free") : "";
    const label = work > hi ? t("over") : work < lo ? (none ? `未見積もり ${none}` : "余力あり") : "範囲内";
    const max = Math.max(hi, work) * 1.12;
    return `<span class="mini-cap">
      <span class="mini-cap-num">${work.toFixed(1)}<small> / ${base.toFixed(1)}</small></span>
      <span class="cap is-mini ${key}" role="img" aria-label="基準 ${base} 時間、作業量 ${work} 時間"><span class="cap-band" style="left:${(lo / max) * 100}%;width:${((hi - lo) / max) * 100}%"></span><span class="cap-fill" style="width:${(work / max) * 100}%"></span></span>
      <span class="verdict ${key}">${key === "is-over" ? icon("alert") : ""}${label}</span></span>`;
  }

  // ---- 画面で使うダイアログ。data-dialog="名前" のボタンで開く ----
  const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
  const WEEKDAY = ["日", "月", "火", "水", "木", "金", "土"];
  const withWeekday = (ymd) => `${ymd}（${WEEKDAY[new Date(`${ymd}T00:00:00Z`).getUTCDay()]}）`;
  // 作るときの初期値は、前の回の最終日の翌日と同じ長さ。前がなければ、今日より後で最初のワークスペースの週の始まりからの 14 日
  function sprintDefaults() {
    const last = Object.values(D.sprints).filter((s) => s.ws === D.workspace).sort((a, b) => (a.end < b.end ? 1 : -1))[0];
    if (!last) {
      const dow = new Date(`${D.today}T00:00:00Z`).getUTCDay();
      return { start: addDays(D.today, (D.settings.weekStart - dow + 7) % 7 || 7), days: 14 };
    }
    return { start: addDays(last.end, 1), days: daysBetween(last.start, last.end) + 1 };
  }
  // スプリントの作成と変更のダイアログ（本番の SprintDialog）。id を渡すと、そのスプリントの値で「直す」として開く。
  // 期間がほかのスプリントと重なるときは、送った後にダイアログの中へ理由（callout.is-danger）を出し、開いたままにする
  function sprintDialog(id) {
    const s = id ? D.sprints[id] : null;
    const d = s ? { start: s.start, days: daysBetween(s.start, s.end) + 1 } : sprintDefaults();
    openDialog(s ? `${t("sprint")}を直す` : `${t("sprint")}を作る`,
      `<div class="form-row">
         <label class="field" for="d-ss"><span class="field-label">開始日</span><input class="input" id="d-ss" type="date" value="${d.start}"></label>
         <label class="field" for="d-sd"><span class="field-label">長さ（日）</span><input class="input" id="d-sd" type="number" min="1" max="28" value="${d.days}"></label>
         <div class="field"><span class="field-label">最終日</span><span class="mono">${withWeekday(addDays(d.start, d.days - 1))}</span></div>
       </div>
       <label class="field" for="d-sn"><span class="field-label">名前（任意）</span><input class="input" id="d-sn" placeholder="空なら期間を名前にします" value="${s && s.name ? esc(s.name) : ""}"></label>
       <p class="field-hint">長さは 1〜28 日。作ったあと、${t("backlog")}から${t("task")}を入れてから始めます。</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="${t("sprint")}を${s ? "保存しました" : "作りました"}">${s ? "保存する" : "作る"}</button>`);
  }

  // 親の選択欄のストーリーの候補（本番の src/lib/parent-options.ts）。木の順（エピックの下、親のないもの）に並べ、
  // エピックの下の候補があるときだけ、親のエピックごとの optgroup にまとめ、親のないストーリーは「親なしの<ストーリー>」にまとめる
  function storyOptions(sids) {
    const order = [...Object.keys(D.epics), null];
    const groups = order.map((eid) => ({ eid, sids: sids.filter((sid) => (D.stories[sid].epic || null) === eid) })).filter((g) => g.sids.length);
    const options = (list) => list.map((sid) => {
      const story = D.stories[sid];
      const kind = story.issueType === "task" ? "issueTask" : story.issueType || "story";
      const title = kind === "story" ? story.title : `${story.title}（${t(kind)}）`;
      return `<option value="${esc(sid)}">${esc(title)}</option>`;
    }).join("");
    if (!groups.some((g) => g.eid !== null)) return options(sids);
    return groups.map((g) => `<optgroup label="${g.eid === null ? `親なしの${t("issue")}` : esc(D.epics[g.eid].title)}">${options(g.sids)}</optgroup>`).join("");
  }
  // エピックとストーリーの削除の確認（本番の TreeDeleteDialog）。kind は "epic" か "story"。
  // opts.empty は配下の無い形（選択肢を出さない）、opts.leaderOnly は「まとめて削除する」を選べない形（リーダーでない人で、他の人の作った配下がある）。
  // opts.cleared はクリア済みで配下のあるエピックの形（配下なしの opts.empty とは組み合わせない。見本の e1 は未完了だが、クリア済みのつもりで見る）。
  // 「配下を親なしで残す」は最初から選べず（disabled）、理由を選択肢の下の .field-hint に出す（サーバーは 409 の epic_finished で断るが、確認を開く時点で止める）。
  // 取り消せない「配下もまとめて削除する」は既定で選ばず（どちらも未選択）、選ぶまで「削除する」は aria-disabled で押せない（理由の .field-hint を aria-describedby で結ぶ）。
  // まとめて削除できない人（opts.leaderOnly）は、どちらも選べず、依頼主かリーダーに完了の取り消しを頼む文を出し、「削除する」は押せないまま。
  // 両方とも引き出しの「⋯」から、引き出しの上に開く。
  function treeDeleteDialog(kind, id, opts = {}) {
    const item = kind === "epic" ? D.epics[id] : D.stories[id];
    const label = t(kind === "story" ? item.issueType || "story" : kind);
    const stories = opts.empty ? 0 : kind === "epic" ? Object.keys(D.stories).filter((sid) => D.stories[sid].epic === id).length : 0;
    const tasks = opts.empty ? 0 : tasksWhere((x) => x.story && (kind === "epic" ? D.stories[x.story].epic === id : x.story === id)).length;
    const has = kind === "epic" ? stories > 0 : tasks > 0;
    const nb = " ";
    const keep = kind === "epic"
      ? `${t("story")}${nb}${stories}${nb}件は親なしの${t("story")}として末尾へ移り、その下の${t("task")}${nb}${tasks}${nb}件は${t("story")}の下のままです。${t("category")}は${t("epic")}の${t("category")}を写します。`
      : `${t("task")}${nb}${tasks}${nb}件は親なしの${t("task")}として末尾へ移ります。${t("category")}は${label}の${t("category")}を写します。`;
    const all = kind === "epic"
      ? `${t("story")}${nb}${stories}${nb}件と${t("task")}${nb}${tasks}${nb}件を削除します。取り込んだ${t("task")}は削除せず、${t("archive")}へ移します。`
      : `${t("task")}${nb}${tasks}${nb}件を削除します。取り込んだ${t("task")}は削除せず、${t("archive")}へ移します。`;
    openDialog(`${label}を削除する`,
      `<p class="wrap-anywhere">「${esc(item.title)}」を削除します。削除したものは画面から消え、この版では戻せません。</p>
       ${has
         ? `<div class="field"><span class="field-label" id="d-del-label">配下の扱い</span>
           <div class="choice-list" role="radiogroup" aria-labelledby="d-del-label">
             <label class="choice"><input type="radio" name="d-del"${opts.cleared ? ` disabled aria-describedby="d-del-cleared"` : " checked"}><div><b>配下を親なしで残す</b><span>${keep}</span></div></label>
             <label class="choice"><input type="radio" name="d-del"${opts.leaderOnly ? ` disabled aria-describedby="d-del-leader"` : ""}><div><b>配下もまとめて削除する</b><span>${all}</span></div></label>
           </div>${opts.cleared ? `<span class="field-hint" id="d-del-cleared">${opts.leaderOnly
             ? `${t("done")}した${t("epic")}は、配下の${t("story")}を親なしで残して削除できません。${t("requester")}か${t("leader")}に、${t("epic")}の${t("done")}を取り消してもらってください。`
             : `${t("done")}した${t("epic")}は、配下の${t("story")}を親なしで残して削除できません。「配下もまとめて削除する」を選ぶか、先に${t("epic")}の${t("done")}を取り消してください。`}</span>` : ""}${opts.leaderOnly ? `<span class="field-hint" id="d-del-leader">配下に他の人が作ったものがあるため、まとめて削除できるのは${t("leader")}だけです。</span>` : ""}</div>`
         : `<p class="field-hint">配下の${t(kind === "epic" ? "story" : "task")}はありません。</p>`}
       <p class="field-hint">完了の記録は残ります。</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button>${opts.cleared
        ? `<button class="btn is-danger" type="button" aria-disabled="true" aria-describedby="d-del-cleared"${opts.leaderOnly ? "" : " data-delete-needs-choice"}>削除する</button>`
        : `<button class="btn is-danger" type="button" data-close-dialog${` data-close-tree-drawer="${kind}:${id}"`} data-toast="${label}を削除しました">削除する</button>`}`);
    document.querySelector(".dialog-sheet").classList.add("is-danger");
  }
  // 種類を変える確認（本番の ConvertKindDialog。#1649）。引き出しの「⋯」と行の「⋯」から開く。変える先をラジオで選び（元の種類は除く）、
  // 引き継ぐものと URL の扱いを出す。変えられないとき（配下がある、完了している）は、選択肢を選べなくして理由を添える。
  // opts.block は送る前に分かる理由（completed、has_children）、opts.alert は送って断られた理由（コメントがある）
  function convertItem(kind, id) {
    return { attr: `data-dialog="convertKind" data-convert-kind="${kind}" data-convert-id="${id}"`, label: "種類を変える", icon: "refresh" };
  }
  function convertKindDialog(kind, id, opts = {}) {
    const item = kind === "task" ? task(id) : kind === "story" ? D.stories[id] : D.epics[id];
    const source = kind === "story" ? (item.issueType === "task" ? "issueTask" : item.issueType || "story") : kind;
    const targets = {
      task: ["story", "epic", "bug", "issueTask"],
      story: ["task", "epic", "bug", "issueTask"],
      bug: ["story", "issueTask", "task", "epic"],
      issueTask: ["story", "bug", "task", "epic"],
      epic: ["story", "task", "bug", "issueTask"],
    }[source];
    const lost = (target) => [
      ...(source === "task" ? [`${t("points")}、${t("assignee")}、${t("delegatee")}、${t("repository")}、${t("todayMark")}の印`] : []),
      ...(source === "story" ? ["受け入れ条件の欄（本文の末尾に写すので、内容は残ります）"] : []),
      ...(source === "epic" ? ["報酬の段階と依頼主"] : []),
      ...(target === "task" ? [`${t("task")}は未着手で、${t("points")}と${t("assignee")}は空になります`] : []),
    ];
    const lostMarkup = (target) => {
      const lines = lost(target);
      return `<span class="field-label">引き継がれないもの</span>${(lines.length ? lines : ["ありません"])
        .map((line) => `<span class="field-hint">${line}</span>`).join("")}`;
    };
    const urlHint = (target) => kind === "story" && ["story", "bug", "issueTask"].includes(target)
      ? "ID、URL、お気に入りはそのままです。変更履歴に種類が残ります。"
      : "作り直すので、URL が変わります。変える前の URL を開くと、変えた先へ案内します。";
    const message = (target) => `${t(source)}を${t(target)}に変えました`;
    const children = kind === "epic" ? t("story") : t("task");
    const reason = opts.block === "completed" ? `${t("done")}しているため、種類を変えられません。先に${t("done")}を取り消してください`
      : opts.block === "has_children" ? `配下に${children}があるため、種類を変えられません。先に配下を別の親へ移すか、削除してください` : "";
    const chooseAgain = Boolean(opts.chooseAgain);
    const canChoose = !reason && (!opts.alert || chooseAgain);
    const initial = canChoose && !chooseAgain ? (targets.includes(opts.to) ? opts.to : targets[0]) : null;
    const alert = opts.alert ?? (chooseAgain
      ? `置く先の${t("epic")}が${t("done")}しているため、${t("story")}・${t("bug")}・${t("issueTask")}には変えられません` : "");
    const reasonId = reason ? "d-conv-reason" : "d-conv-alert";
    const hintId = chooseAgain ? "d-conv-again" : initial ? "d-conv-hint" : reasonId;
    openDialog(`「${esc(item.title)}」の種類を変える`,
      `<div class="field"><span class="field-label" id="d-conv-label">変える先</span>
         <div class="choice-list" role="radiogroup" aria-labelledby="d-conv-label"${chooseAgain ? ' aria-describedby="d-conv-again"' : ""}>
           ${targets.map((k) => {
             const disabled = !canChoose || (chooseAgain && k !== "epic");
             return `<label class="choice"><input type="radio" name="d-conv" value="${k}"${k === initial ? " checked" : ""}${disabled ? ` disabled aria-describedby="${reasonId}"` : ""}><div><b>${t(k)}</b></div></label>`;
           }).join("")}
         </div>
         ${reason ? `<span class="field-hint" id="d-conv-reason">${reason}</span>` : ""}
         ${chooseAgain ? '<span class="field-hint" id="d-conv-again">変える先を選び直してください。</span>' : ""}</div>
       <div class="field"><span class="field-label">引き継ぐもの</span><span class="field-hint">題、本文、${t("due")}、リンク、${t("requester")}、${t("category")}</span></div>
       <div class="field" id="d-conv-lost"${initial ? "" : " hidden"}>${initial ? lostMarkup(initial) : ""}</div>
       <p class="field-hint" id="d-conv-hint"${initial ? "" : " hidden"}>${initial ? urlHint(initial) : ""}</p>
       ${alert ? `<div class="callout is-danger" role="alert" id="d-conv-alert">${icon("alert")}<span>${alert}</span></div>` : ""}`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button>
       <button class="btn is-primary" type="button" id="d-conv-submit" aria-describedby="${hintId}"${initial ? ` data-close-dialog data-toast="${message(initial)}"` : ' aria-disabled="true"'}>変える</button>`);
    if (!canChoose) return;
    const lostField = document.getElementById("d-conv-lost");
    const hint = document.getElementById("d-conv-hint");
    const submit = document.getElementById("d-conv-submit");
    for (const input of document.querySelectorAll('input[name="d-conv"]:enabled')) {
      input.addEventListener("change", () => {
        lostField.innerHTML = lostMarkup(input.value);
        lostField.hidden = false;
        hint.textContent = urlHint(input.value);
        hint.hidden = false;
        const again = document.getElementById("d-conv-again");
        if (again) again.hidden = true;
        input.closest('[role="radiogroup"]').removeAttribute("aria-describedby");
        submit.setAttribute("aria-describedby", hint.id);
        submit.removeAttribute("aria-disabled");
        submit.dataset.closeDialog = "";
        submit.dataset.toast = message(input.value);
      });
    }
  }
  // 実データを変えず、検索で候補を絞ったときと、循環で断られたときのダイアログを見せる。
  function taskDependencyDialog(trigger) {
    const waiting = task(trigger?.dataset.dependencyTask || "t1");
    const query = trigger?.dataset.state === "empty" ? "月次集計" : "";
    const rejected = trigger?.dataset.state === "cycle" ? "t3" : "";
    const available = tasksWhere((item) => item.ws === waiting.ws && item.id !== waiting.id &&
      !taskDependencyPairs().some(([prior, waitingId]) => prior === item.id && waitingId === waiting.id));
    openDialog(t("taskDependencyChoose"),
      `<form class="form" id="d-dependency-search">
        <div class="field"><label class="field-label" for="d-dependency-query">${t("taskDependencySearch")}</label>
          <input class="input" type="search" id="d-dependency-query" value="${query}"></div>
        <div class="form-actions"><button class="btn is-sm" type="submit">${t("taskDependencySearchButton")}</button></div>
      </form>
      <div id="d-dependency-results"></div>
      <p class="field-error" id="d-dependency-cycle" role="alert" hidden>${t("taskDependencyCycle")}</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button>
      <button class="btn is-primary" type="button" id="d-dependency-add" aria-disabled="true">${t("taskDependencyAdd")}</button>`);
    const form = document.getElementById("d-dependency-search"), input = document.getElementById("d-dependency-query");
    const results = document.getElementById("d-dependency-results"), error = document.getElementById("d-dependency-cycle");
    const add = document.getElementById("d-dependency-add");
    const choice = () => document.getElementById("d-dependency-choice");
    const showError = (visible) => {
      error.hidden = !visible;
      if (visible) choice()?.setAttribute("aria-describedby", error.id);
      else choice()?.removeAttribute("aria-describedby");
    };
    const show = (selected = "") => {
      const words = input.value.toLowerCase().trim().split(/\s+/);
      const matches = available.filter((item) => words.every((word) => item.title.toLowerCase().includes(word)));
      results.innerHTML = matches.length ? `<div class="field"><label class="field-label" for="d-dependency-choice">${t("taskDependencyCandidate")}</label>
        <select class="select" id="d-dependency-choice"><option value="">${t("taskDependencySelect")}</option>${matches.map((item) =>
          `<option value="${esc(item.id)}"${selected === item.id ? " selected" : ""}>${t("taskDependencyOption").replace("{status}", taskDependencyStatus(item)).replace("{title}", () => esc(item.title))}</option>`).join("")}</select></div>`
        : `<p class="props-note" role="status">${t("taskDependencyNoCandidates")}</p>`;
      add.setAttribute("aria-disabled", String(!selected)); showError(Boolean(selected));
    };
    show(rejected);
    form.addEventListener("submit", (event) => { event.preventDefault(); show(); });
    results.addEventListener("change", () => { add.setAttribute("aria-disabled", String(!choice()?.value)); showError(false); });
    add.addEventListener("click", () => {
      const selected = choice()?.value;
      if (!selected) return;
      if (taskDependencyPairs().some(([prior, waitingId]) => prior === waiting.id && waitingId === selected)) showError(true);
      else closeDialog();
    });
  }
  const DIALOGS = {
    appVersionReload: () => {
      openDialog(t("appVersionReloadTitle"),
        `<p id="app-version-reload-warning">${t("appVersionReloadWarning")}</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>やめる</button><button class="btn" type="button" data-app-version-reload>${t("reloadPage")}</button>`);
      document.querySelector("#dialog [role=dialog]").setAttribute("aria-describedby", "app-version-reload-warning");
    },
    taskDependency: taskDependencyDialog,
    // 先のスプリントに入れる（本番の SprintTaskPicker）。計画の画面の「<バックログ>から入れる」から開く。
    // ストーリーを見出しにして配下の未完了のタスクを並べ、見出しのチェックで配下をまとめて選び、1件ずつ外せる（一部だけなら indeterminate）。
    // 親のないタスクは別の見出し。タイトルで絞る検索欄、高さに上限のある一覧、足元に選んだ件数と主ボタン
    sprintTaskAdd: () => {
      const open = (x) => !x.doneAt && x.ws === "wa" && x.sprint !== "sp16";
      const groups = Object.keys(D.stories).map((sid) => ({ sid, title: D.stories[sid].title, list: tasksWhere((x) => open(x) && x.story === sid) }))
        .filter((g) => g.list.length);
      const roots = tasksWhere((x) => open(x) && !x.story);
      // ストーリーは見出しで丸ごと選び、配下は名前だけを並べる（#1932）。親のないタスクは1件ずつ選ぶ
      const picked = (groups[0] ? 1 : 0) + (roots[0] ? 1 : 0);
      const child = (x) => `<div class="pick-row is-child"><span>${esc(x.title)}</span></div>`;
      const row = (x, checked) => `<label class="pick-row is-child"><input type="checkbox" ${checked ? "checked" : ""}><span>${esc(x.title)}<span class="pick-meta">${x.pts == null ? "未見積もり" : `${x.pts} pt`}${x.sprint ? `・${t("sprint")}「${esc(sprintLabel(x.sprint))}」から移します` : ""}</span></span></label>`;
      openDialog(`${t("sprint")}「${esc(sprintLabel("sp16"))}」に入れる`,
        `<p class="field-hint" id="d-pick-hint">${t("story")}を選ぶと、配下の${t("task")}ごと入れます。配下の${t("task")}だけを選ぶことはできません。ほかの${t("sprint")}に入っているものは、こちらへ移します。</p>
         <label class="search">${icon("search")}<input type="search" aria-label="${t("task")}と${t("story")}のタイトルで絞る" placeholder="タイトルで絞る"></label>
         <div class="pick-list" role="group" aria-label="入れる${t("task")}" aria-describedby="d-pick-hint">
           ${groups.map((g, gi) => `<div class="pick-group"><label class="pick-row is-head"><input type="checkbox" ${gi === 0 ? "checked" : ""}><span>${esc(g.title)}<span class="pick-meta">未完了の${t("task")} ${g.list.length} 件</span></span></label>
             ${g.list.map(child).join("")}</div>`).join("")}
           ${roots.length ? `<div class="pick-group"><div class="pick-row is-head"><span>親のない${t("task")}</span></div>${roots.map((x, i) => row(x, i === 0)).join("")}</div>` : ""}
         </div>`,
        `<span class="pick-count">${picked} 件を選んでいます</span><button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="${picked} 件入れました">${picked} 件入れる</button>`);
    },
    sprintCreate: () => sprintDialog(null),
    // 始まる前のスプリントを直す（本番の SprintDialog）。計画の画面の先のスプリントの「直す」から開く。欄は作るときと同じ
    sprintEdit: () => sprintDialog("sp16"),
    // 始まる前のスプリントの削除（本番は ConfirmDialog）。計画の画面の先のスプリントの「削除する」から開く
    deleteSprint: () => {
      openDialog(`${t("sprint")}を削除する`,
        `<p>${t("sprint")}「${esc(sprintLabelWithPeriod("sp16"))}」を削除します。削除したものは画面から消え、この版では戻せません。</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>やめる</button><button class="btn is-danger" type="button" data-close-dialog data-toast="${t("sprint")}を削除しました">削除する</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    // API トークンを発行した直後（本番は ApiTokensSetting の Dialog）。マイプロフィールの「発行する」から開く。
    // 生の値はこのダイアログの中にだけ出し、閉じると二度と出せない。値は固定の架空の値
    tokenIssued: () => {
      openDialog("API トークンを発行しました",
        `<p>「手元の CLI」の値です。</p>
         <div class="field"><label class="field-label" for="d-token">トークンの値</label>
           <div class="input-row"><input class="input mono" id="d-token" value="bnp_Qm7tX2vLr9aKpE4wZc8hN3bYd6fGs1uJ0oTiRl5eWxA" readonly spellcheck="false" autocomplete="off">
             <button class="btn" type="button" data-toast="トークンの値をコピーしました">${icon("link")}コピーする</button></div></div>
         <div class="callout is-warn">${icon("alert")}<span>この値は二度と見られません。閉じる前にコピーして、安全な場所に保管してください。</span></div>
         <p class="field-hint">2027/01/29 09:00 まで使えます。</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>閉じる</button>`, true);
    },
    // API トークンの取消の確認（本番は ConfirmDialog）。マイプロフィールの一覧の「取り消す」から開く。取り消せない旨を書く
    tokenRevoke: () => {
      openDialog("API トークン「手元の CLI」を取り消しますか",
        `<p>取り消すと、このトークンはすぐ使えなくなります。元に戻せません。使っている CLI や MCP は、新しく発行したトークンに替えてください。</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>やめる</button><button class="btn is-danger" type="button" data-close-dialog data-toast="「手元の CLI」を取り消しました">取り消す</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    // 今のセッションと同時刻以前のほかのセッションと、すべての API トークンを無効にする確認（本番は ConfirmDialog）。API トークンの節の末尾の
    // 「ほかの端末とトークンを締め出す」から開く。元に戻せない旨と、このブラウザと後からログインした端末が残る旨を書く
    tokenRevokeAll: () => {
      openDialog("ほかの端末とトークンを締め出しますか",
        `<p>ほかの端末のログインと、発行済みのすべての API トークンを使えなくします。このブラウザのログインは残ります。</p><p>後からログインした端末は残ります。疑わしいときは「やめる」で戻り、このブラウザでログインし直してから実行してください。</p><p>元に戻せません。使っている CLI や MCP は、新しく発行したトークンに替えてください。</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>やめる</button><button class="btn is-danger" type="button" data-close-dialog data-toast="ほかの端末のセッション2件と、API トークン2件を締め出しました">締め出す</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    // スプリントを始めるダイアログ（本番は SprintStartDialog）。押したボタンの data-state で状態を替える。
    // active: 進行中のスプリントが既にある（開いた時点から理由を出し、「始める」を押せなくする）、
    // ended: 最終日が今日より前（押した後に理由を出して開いたまま）、toolong: ゴールが 200 字を超えた（欄の下に理由）
    sprintStart: (el) => {
      const state = (el && el.dataset && el.dataset.state) || "";
      const sprint = `${t("sprint")}`;
      const lead = state === "active"
        ? `<div class="callout is-danger" role="alert">${icon("alert")}<span>進行中の${sprint}があるので、始められません。終えてから始めてください</span></div>`
        : `<div class="callout is-warn">${icon("alert")}<span>未見積もりが 1 件あります。始めることはできます。</span></div>`;
      const goalError = state === "toolong"
        ? `<span class="field-error" id="d-goal-error" role="alert">${icon("alert")}${t("sprintGoal")}は 200 字までです</span>` : "";
      const submitError = state === "ended"
        ? `<div class="callout is-danger" role="alert">${icon("alert")}<span>この${sprint}は最終日を過ぎているので、始められません。期間を直すか、削除して作り直してください</span></div>` : "";
      openDialog(`${sprint}を始める`,
        `<p>${t("sprint")}「${sprintLabelWithPeriod("sp15")}」を始めます。入っている${t("task")}は 3 件、11 pt です。</p>
         ${lead}
         <label class="field${state === "toolong" ? " is-invalid" : ""}" for="d-goal"><span class="field-label">${t("sprintGoal")}</span><textarea class="textarea" id="d-goal" placeholder="この${sprint}で何ができるようになるか" aria-describedby="d-goal-hint${goalError ? " d-goal-error" : ""}"${state === "toolong" ? ` aria-invalid="true"` : ""}></textarea>${goalError}<span class="field-hint" id="d-goal-hint">空でも始められます。200 字まで書け、${t("plan")}と${t("board")}の画面に出ます。</span></label>
         ${submitError}`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button"${state === "active" ? ` aria-disabled="true"` : ` data-close-dialog data-toast="${sprint}を始めました"`}>始める</button>`);
    },
    // 進行中のスプリントを延ばす（本番の SprintExtendDialog）。日数の下に範囲の添え書きを置き、新しい最終日とずれる分の予告は
    // aria-live の1つの領域に入れる。名前の無いスプリントは期間が名前なので、冒頭の期間を重ねない。後ろが動かないとき（data-state="none"）は、その旨を出す
    sprintExtend: (el) => {
      const none = el && el.dataset.state === "none";
      const id = none ? "spb" : "sp14";
      const s = D.sprints[id];
      const period = `<span class="mono">${md(s.start)}〜${md(s.end)}</span>`;
      const head = s.name ? `${sprintLabel(id)}（${period}）` : period;
      const shift = (to, before, after) => `<div class="field"><span class="field-label">${sprintLabel(to)}</span><span><span class="mono">${before} → ${after}</span> <span>（2 日）</span></span></div>`;
      const preview = none
        ? `<p class="props-note">後ろの${t("sprint")}は動きません</p>`
        : `${shift("sp15", "10/27〜11/9", "10/29〜11/11")}${shift("sp16", "11/10〜11/23", "11/12〜11/25")}`;
      openDialog(`${t("sprint")}を延ばす`,
        `<p>${head}</p>
         <div class="field"><label class="field-label" for="d-days">延ばす日数</label><input class="input" id="d-days" type="number" min="1" max="14" value="2" aria-describedby="d-days-hint"><p class="field-hint" id="d-days-hint">1〜14 日</p></div>
         <div class="form-fields" aria-live="polite">
           <div class="field"><span class="field-label">新しい最終日</span><span class="mono">2026-10-28</span></div>
           ${preview}
         </div>
         <p class="field-hint">延ばした${t("sprint")}はベロシティの計算から除きます。</p>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="${t("sprint")}を 2 日延長しました">2 日延長する</button>`);
    },
    // 右下のフィードバックの入口から開く（本番の FeedbackLauncher.svelte）。data-state="failed" で送れなかったとき（入力を残して理由を出す）、
    // data-state="sending" で送っている途中（欄は読むだけ、送るボタンは止めて「送っています…」。閉じる操作は止めない）
    feedback: (el) => {
      const failed = el?.dataset.state === "failed";
      const sending = el?.dataset.state === "sending";
      // data-state="stalled" で、応答が 30 秒来ずに送り直せるようにした状態（欄と送るボタンを戻し、欄の下に囲みで知らせる）
      const stalled = el?.dataset.state === "stalled";
      const hint = t("feedbackHint").replace("{max}", "5,000");
      // data-images="1" で画像を1枚付けた状態、"3" で上限の3枚（付ける欄は止める）、"over" でドラッグを重ねた状態、"rejected" で付けられなかった理由を出した状態
      const imageState = el?.dataset.images ?? "";
      const imageCount = imageState === "3" ? 3 : imageState === "1" ? 1 : 0;
      const imageRule = (text) => text.replace("{count}", "3").replace("{size}", "4").replace("{side}", "8,192");
      const imageNames = ["画面.png", "列の見出し.webp", "貼り付け.jpeg"];
      const imageRows = Array.from({ length: imageCount }, (_, i) => `<li class="file-row"><span class="file-preview" aria-hidden="true">${icon("image")}</span><div class="file-main"><span class="file-name">${imageNames[i]}</span><span class="file-meta mono">${[ "812 KiB", "1.4 MiB", "96 KiB" ][i]}</span></div><div class="file-actions"><button class="btn is-sm is-quiet" type="button" aria-label="${t("feedbackImageRemoveLabel").replace("{name}", imageNames[i])}">${t("feedbackImageRemove")}</button></div></li>`).join("");
      const imageZone = imageCount >= 3
        ? `<div class="dropzone is-disabled">${icon("alert")}<span class="dropzone-text"><b>${imageRule(t("feedbackImageFull"))}</b><span id="d-fb-image-hint">${t("feedbackImageFullHint")}</span></span></div>`
        : `<div class="dropzone${imageState === "over" ? " is-over" : ""}">${icon("upload")}<span class="dropzone-text"><b>${imageState === "over" ? t("feedbackImageDropOver") : t("feedbackImageDrop")}</b><span id="d-fb-image-hint">${imageRule(t("feedbackImageHint"))}</span></span><button class="btn is-sm" type="button" aria-describedby="d-fb-image-hint">${icon("clip")}${t("feedbackImageChoose")}</button></div>`;
      const imageProblem = imageState === "rejected"
        ? `<span class="field-error" role="alert">${icon("alert")}${t("feedbackImageRejected").replace("{name}", "動画.gif").replace("{reason}", t("feedbackImageUnsupported"))}</span>`
        : "";
      openDialog(t("feedbackTitle"),
        `<div class="callout is-info" id="d-fb-public">${icon("alert")}<span>${t("feedbackPublic")} <a href="#" target="_blank" rel="noopener noreferrer">${t("feedbackPrivacy")}${icon("external")}<span class="visually-hidden">${t("markdownNewTab")}</span></a></span></div>
         <div class="field${failed ? " is-invalid" : ""}"><label class="field-label" for="d-fb">${t("feedbackField")}</label><textarea class="textarea" id="d-fb" rows="6" aria-describedby="d-fb-public d-fb-hint${failed ? " d-fb-error" : ""}"${failed ? ' aria-invalid="true"' : ""}${sending ? " readonly" : ""}>${failed || sending || stalled ? "ボードの列の見出しが、狭い幅で2行に折れて読みにくいです。" : ""}</textarea><p class="field-hint" id="d-fb-hint">${hint}</p>${stalled ? `<div class="callout is-warn">${icon("alert")}<span>${t("feedbackStalled")}</span></div>` : ""}${failed ? `<span class="field-error" id="d-fb-error" role="alert">${icon("alert")}${t("feedbackRateLimited")}</span>` : ""}</div>
         <div class="field${imageProblem ? " is-invalid" : ""}" role="group" aria-labelledby="d-fb-image-label"><span class="field-label" id="d-fb-image-label">${t("feedbackImageField")}</span>${imageRows ? `<ul class="files" aria-label="${t("feedbackImageListLabel")}">${imageRows}</ul>` : ""}${imageZone}${imageProblem}</div>
         <span class="visually-hidden" role="status">${sending ? t("feedbackSending") : stalled ? t("feedbackStalled") : ""}</span>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button>${sending ? `<button class="btn is-primary" type="button" aria-disabled="true">${t("feedbackSending")}</button>` : `<button class="btn is-primary" type="button" data-close-dialog data-toast="${t("feedbackSent")}">${t("feedbackSend")}</button>`}`);
    },
    // ボードの列の上限（本番の ColumnLimitDialog）。空にして決めると上限を外す
    columnLimit: (el) => {
      const c = D.columns.find((item) => item.id === el?.dataset.column) || D.columns[1];
      openDialog(`${t("column")}の上限`,
        `<p>「${esc(c.name)}」に置く${t("task")}の数の目安です。超えても移せて、作れますが、件数が警告の色になります。</p>
         <div class="field"><label class="field-label" for="d-limit">上限（件）</label><input class="input" id="d-limit" type="number" min="1" max="99" step="1" inputmode="numeric" value="${c.limit ?? ""}" aria-describedby="d-limit-hint"><p class="field-hint" id="d-limit-hint">1〜99 の整数。空にすると上限なし</p></div>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="「${esc(c.name)}」の上限を決めました">決める</button>`);
    },
    // 進行中のスプリントの名前とゴールを直す（本番の SprintDialog の進行中）。期間は変えられないので、開始日と長さの欄は出さない
    sprintEditActive: () => {
      const s = D.sprints.sp14;
      openDialog(`${t("sprint")}を直す`,
        `<label class="field" for="d-an"><span class="field-label">名前（任意）</span><input class="input" id="d-an" placeholder="空なら期間を名前にします" value="${esc(s.name)}"></label>
         <div class="field"><label class="field-label" for="d-ag">${t("sprintGoal")}</label><textarea class="textarea" id="d-ag" aria-describedby="d-ag-hint" rows="3">${esc(s.goal)}</textarea><p class="field-hint" id="d-ag-hint">200 字まで。空にすると消えます</p></div>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="${t("sprint")}を保存しました">保存する</button>`);
    },
    sprintEnd: () => openDialog(`${t("sprint")}を終える`,
      `<p>${t("sprint")}「${sprintLabelWithPeriod("sp14")}」を終えます。終えた${t("sprint")}の期間と中身は、あとから変えられません。</p>
       <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="field-label">終わらなかった${t("task")} 7 件の行き先</legend>
         <div class="choice-list">
           <label class="choice"><input type="radio" name="d-carry" checked><div><b>${t("sprint")}「${sprintLabelWithPeriod("sp15")}」へ持ち越す</b><span>同じ${t("task")}をそのまま移します。</span></div></label>
           <label class="choice"><input type="radio" name="d-carry"><div><b>${t("backlog")}へ戻す</b><span>どの${t("sprint")}にも入っていない状態にします。</span></div></label>
         </div></fieldset>
       <div class="field"><span class="field-label">${t("sprintGoal")}は達成できましたか</span>
         <p class="props-note">${esc(D.sprints.sp14.goal)}</p>
         <div class="segmented" role="radiogroup"><label><input type="radio" name="d-goal" checked><span>達成した</span></label><label><input type="radio" name="d-goal"><span>達成していない</span></label></div></div>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="${t("sprint")}「${sprintLabel("sp14")}」を終えました">終える</button>`),
    createTask: () => openDialog(`${t("create")}`,
      `<label class="field" for="d-title"><span class="field-label">タイトル</span><input class="input" id="d-title" placeholder="何をするか"></label>
       <div class="form-row is-start">
         <label class="field" for="d-parent"><span class="field-label">親の課題</span><select class="select" id="d-parent"><option>なし</option>${storyOptions(Object.keys(D.stories).filter((sid) => !D.stories[sid].doneAt))}</select></label>
         <label class="field" for="d-who"><span class="field-label">${t("assignee")}</span><select class="select" id="d-who"><option>担当なし</option>${Object.values(D.users).filter((u) => !u.left).map((u) => `<option>${esc(u.name)}</option>`).join("")}</select></label>
       </div>
       <div class="field"><span class="field-label">リポジトリ</span>${repoPicker("d-repo")}
         <span class="field-hint">複数のリポジトリにまたがる作業は、リポジトリごとに${t("task")}を分けます。</span></div>
       <div class="field"><label class="field-label" for="d-cat">${t("category")}</label>${categorySelect("d-cat", null, false)}
         <span class="field-hint">${t("category")}は親なしの${t("task")}だけが持ちます。親を選んでいるあいだは、この欄の代わりに親の${t("category")}を「親から引き継ぎ」で示します。</span></div>
       <div class="field"><span class="field-label">${t("points")}</span>
         <div class="segmented" role="radiogroup">${["未", 0, 1, 2, 3, 5, 8, 13].map((v, i) => `<label><input type="radio" name="d-pts" ${i === 0 ? "checked" : ""}><span>${v}</span></label>`).join("")}</div>
         <span class="field-hint">「未」は未見積もり。</span></div>
       <div class="field"><span class="field-label">添付ファイル</span>${attachments("new", { button: true })}
         <span class="field-hint">保存せずに閉じると、上げたファイルは 1 日で消えます。</span></div>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="${t("backlog")}の末尾に足しました">${t("create")}</button>`),
    // ショートカットの一覧（本番の ShortcutHelp）。? で開く。今の画面のキーを上に、どの画面でも効くキーをその下に並べる。カタログはスプリントの例。画面の見本では、その画面のカード操作だけを追加する。
    shortcutHelp: () => {
      const group = (title, rows) => `<section class="shortcut-group"><h3 class="shortcut-group-title">${title}</h3><dl class="shortcut-list">${rows.map(([name, key]) => `<div class="shortcut-row"><dt>${name}</dt><dd><kbd class="kbd">${key}</kbd></dd></div>`).join("")}</dl></section>`;
      const sprintRows = (page?.current === "sprint" || (location.pathname.split("/").pop() || "index.html") === "index.html") && D.sprints.sp14
        ? [[`選んだカードを隣の${t("column")}へ（${t("done")}のカードは左で戻す）`, "Alt + ← →"], [`選んだ未完了カードを${t("column")}の中で動かす`, "Alt + ↑ ↓"], [`${t("column")}の末尾の空の行に題を打ち、${t("task")}を足す`, "Enter"]]
        : [];
      openDialog("ショートカットの一覧",
        group("この画面", [[`${t("task")}を書く`, "c"], ...sprintRows]) +
        group("どの画面でも", [[t("navSearchLabel"), keyHints.mac ? "⌘K" : "Ctrl K"], [`${t("backlog")}へ移る`, "g b"], [`${t("pageToday")}へ移る`, "g t"], ["ショートカットの一覧", "?"]]),
        "");
    },
    // 引き出しで書きかけの欄があるまま閉じる（か別のタスクへ移る）ときに、捨てるかを確かめる。安全な側（続ける）を主ボタンにする
    discardDraft: () => {
      openDialog("書きかけを捨てますか",
        `<p>保存していない変更があります。捨てると元に戻せません。</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>書き続ける</button><button class="btn is-danger" type="button" data-discard-draft>捨てる</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    // タスクの親を移す（本番の MoveParentDialog）。移す先は親なしと、完了していないストーリー（今の親を除く）。移す先の末尾に置く
    moveTask: () => {
      const x = tasksWhere((task) => task.story === "s4" && !task.doneAt)[0];
      const others = Object.keys(D.stories).filter((sid) => sid !== "s4" && !D.stories[sid].doneAt);
      openDialog(`「${esc(x ? x.title : "")}」の親を移す`,
        `<label class="field" for="d-move"><span class="field-label">移す先</span><select class="select" id="d-move" aria-describedby="d-move-hint"><option>親なし</option>${storyOptions(others)}</select>
           <span class="field-hint" id="d-move-hint">移す先の末尾に置きます。</span></label>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog>移す</button>`);
    },
    // ボードのカードの「列を変更」（本番の CardColumnDialog。#1500）。移す先は今の列を除いた列で、完了の列は最後。今の列の次の列を選んでおく
    cardColumn: (el) => {
      const x = task(el?.dataset?.cardId) || tasksWhere((item) => item.sprint && !item.doneAt)[0];
      const at = D.columns.findIndex((c) => c.id === x.col);
      const next = D.columns[at + 1] && !D.columns[at + 1].done ? D.columns[at + 1].id : D.columns.find((c) => c.id !== x.col && !c.done)?.id;
      const options = D.columns.filter((c) => c.id !== x.col).map((c) => `<option value="${c.id}"${c.id === next ? " selected" : ""}>${esc(c.done ? t("done") : c.name)}</option>`).join("");
      openDialog(esc(cardText("cardColumnChangeTitle", x.title)),
        `<label class="field" for="d-card-column"><span class="field-label">${esc(cardText("cardColumnChangeField"))}</span><select class="select" id="d-card-column" aria-describedby="d-card-column-hint">${options}</select>
           <span class="field-hint" id="d-card-column-hint">${esc(cardText("cardColumnChangeHint"))}</span></label>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-card-column-set="${x.id}">${esc(t("cardColumnChangeSubmit"))}</button>`);
    },
    // ボードのカードの「親を変更」（本番は MoveParentDialog を、story-choices で読んだ候補で開く。#1500）
    cardParent: (el) => {
      const x = task(el?.dataset?.cardId) || tasksWhere((item) => item.sprint && !item.doneAt)[0];
      const others = Object.keys(D.stories).filter((sid) => sid !== x.story && !D.stories[sid].doneAt);
      openDialog(`「${esc(x.title)}」の親を移す`,
        `<label class="field" for="d-card-parent"><span class="field-label">移す先</span><select class="select" id="d-card-parent" aria-describedby="d-card-parent-hint">${x.story ? `<option value="">親なし</option>` : ""}${storyOptions(others)}</select>
           <span class="field-hint" id="d-card-parent-hint">移す先の末尾に置きます。</span></label>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-card-parent-set="${x.id}">移す</button>`);
    },
    // ストーリーの親を移す（本番の MoveParentDialog。タスクの親を移すのと同じ部品）。移す先は親なしと、完了していないエピック（今の親を除く）
    moveStory: (el) => {
      const st = D.stories[el?.dataset?.storyId] || D.stories.s1;
      const others = Object.entries(D.epics).filter(([eid, e]) => eid !== st.epic && !e.cleared);
      openDialog(`「${esc(st.title)}」の親を移す`,
        `<label class="field" for="d-move-story"><span class="field-label">移す先</span><select class="select" id="d-move-story" aria-describedby="d-move-story-hint"><option>親なし</option>${others.map(([, e]) => `<option>${esc(e.title)}</option>`).join("")}</select>
           <span class="field-hint" id="d-move-story-hint">移す先の末尾に置きます。</span></label>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog>移す</button>`);
    },
    // エピックとストーリーの削除（本番の TreeDeleteDialog）。それぞれのダイアログの下の「この<エピック>を削除する」から開く。
    // 配下の件数と、配下の扱い（既定は残す）を選ばせる。配下が無ければ選ばせず、その旨だけを出す。長いタイトルは折り返す
    convertKind: (el) => convertKindDialog(el?.dataset?.convertKind || "task", el?.dataset?.convertId || "t1", { to: el?.dataset?.convertTo }),
    convertStoryHasChildren: () => convertKindDialog("story", "s4", { block: "has_children" }),
    convertEpicCompleted: () => convertKindDialog("epic", "e1", { block: "completed" }),
    convertChooseAgain: () => convertKindDialog("task", "t1", { chooseAgain: true }),
    convertTaskComments: () => convertKindDialog("task", tasksWhere((x) => x.story && !x.doneAt)[0].id,
      { alert: `コメントがある${t("task")}は、種類を変えられません。コメントは変えた先へ移せないためです` }),
    deleteEpic: (el) => treeDeleteDialog("epic", el?.dataset?.treeDeleteId || "e1"),
    deleteStory: (el) => treeDeleteDialog("story", el?.dataset?.treeDeleteId || "s4"),
    deleteEpicCleared: () => treeDeleteDialog("epic", "e1", { cleared: true }),
    deleteEpicClearedLeaderOnly: () => treeDeleteDialog("epic", "e1", { cleared: true, leaderOnly: true }),
    deleteStoryEmpty: () => treeDeleteDialog("story", "s4", { empty: true }),
    deleteStoryLeaderOnly: () => treeDeleteDialog("story", "s4", { leaderOnly: true }),
    editRecord: () => openDialog("完了の記録を直す",
      `<p class="props-note">「ランク表示の文言を直す」の記録です。直したことは変更の履歴に残ります。</p>
       <div class="form-row">
         <label class="field" for="d-rp"><span class="field-label">${t("points")}</span><select class="select" id="d-rp">${[0, 1, 2, 3, 5, 8, 13].map((v) => `<option ${v === 1 ? "selected" : ""}>${v}</option>`).join("")}</select></label>
         <label class="field" for="d-rat"><span class="field-label">完了日時</span><input class="input" id="d-rat" value="2026-10-07 10:30"></label>
         <label class="field" for="d-rm"><span class="field-label">計上月</span><input class="input" id="d-rm" value="2026-10"></label>
       </div>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="記録を直しました">直す</button>`),
    createWorkspace: () => openDialog(`${t("workspace")}を作る`,
      `<label class="field" for="d-wn"><span class="field-label">名前</span><input class="input" id="d-wn" placeholder="例: 保守チーム"></label>
       <label class="field" for="d-wl"><span class="field-label">最初の${t("leader")}</span><select class="select" id="d-wl">${Object.values(D.users).filter((u) => !u.left).map((u) => `<option>${esc(u.name)}</option>`).join("")}</select><span class="field-hint">自分でもかまいません。あとから${t("leader")}を足せます。</span></label>
       <p class="field-hint">${t("column")}は「未着手、作業中、レビュー、${t("done")}」、決まった欄は「受け入れ基準」、換算は 1 ${t("points")} = 4 時間、週の始まりは月曜、タイムゾーンは Asia/Tokyo（このブラウザの設定）で作ります。あとから設定で変えられます。</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-workspace-created="d-wn">作る</button>`),
    // 作った後（本番の WorkspaceCreateDialog の完了の表示）。同じダイアログの中身を差し替える。
    // 「続けて作る」は空のフォームに戻って名前の欄へ、「開く」は作った${t("workspace")}のバックログへ移る。×、Esc、背景で閉じたら今の画面に残る
    workspaceCreated: (name) => openDialog(`${t("workspace")}を作りました`,
      `<div class="callout is-ok">${icon("check")}<span class="wrap-anywhere">${esc(name)}</span></div>`,
      `<button class="btn is-quiet" type="button" data-workspace-again>続けて作る</button><a class="btn is-primary" href="backlog.html">開く</a>`),
    closeWorkspace: (el) => {
      const settingsName = el?.dataset.workspaceName;
      const name = settingsName ?? D.admin.workspaces.find((w) => !w.closed)?.name ?? "";
      const confirm = settingsName === undefined ? `data-toast="${t("workspace")}を終了しました"` : "data-confirm-workspace-close";
      return openDialog(`「${esc(name)}」を終了しますか？`,
        `<p>終了すると読み取り専用になり、中の書き込みと外部サービスとの同期が止まります。再開はこの画面から行えます。</p>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog ${confirm}>終了する</button>`);
    },
    // ユーザーを無効にする前の確認（本番の UsersSetting の ConfirmDialog）。押した行の data-name と data-admin で文を作る。
    // 管理者なら指名も解除することを添える。本文は本番の辞書（userDisableText、userDisableAdminNote、userDisableEnableNote）と同じ文
    disableUser: (el) => {
      const name = esc(el?.dataset.name ?? user("u3").name);
      openDialog(`${name}を無効にしますか？`,
        `<p>${name}はこの${t("organization")}に入れなくなります。すべての${t("workspace")}から外れ、担当していた未完了の${t("task")}は担当なしに戻り、承諾待ちの招待は取り消します。完了の記録は残ります。</p>
         ${el?.dataset.admin === "true" ? `<p>${t("admin")}の指名も解除します。</p>` : ""}
         <p>有効に戻しても所属と${t("admin")}の指名は戻りません。もう一度使ってもらうには、${t("workspace")}に招待し直してください。</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>やめる</button><button class="btn is-danger" type="button" data-close-dialog data-toast="${name}を無効にしました">無効にする</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    // 自分の管理者を解除する前の確認（本番の UsersSetting）。ほかに管理者がいるときだけ開く（自分だけなら、開かずにトーストで断る）
    revokeSelfAdmin: () => {
      openDialog(`自分の${t("admin")}を解除しますか？`,
        `<p>解除すると、この画面を開けなくなります。${t("admin")}に戻るには、ほかの${t("admin")}に指名し直してもらいます。</p>`,
        `<button class="btn is-primary" type="button" data-close-dialog>やめる</button><button class="btn is-danger" type="button" data-close-dialog data-toast="${esc(user(D.me).name)}の${t("admin")}を解除しました">解除する</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    createOrganization: () => openDialog(`${t("organization")}を作る`,
      `<label class="field" for="d-ks"><span class="field-label">URL の名前（slug）</span><input class="input mono" id="d-ks" placeholder="例: sakura-dev"><span class="field-hint">英小文字、数字、ハイフンで 2〜40 字。あとから変えられません。</span></label>
         <label class="field" for="d-kn"><span class="field-label">表示名</span><input class="input" id="d-kn" placeholder="例: さくら開発"></label>
       ${loginTarget("d-ka", { title: `最初の${t("admin")}のログインの手段`, hints: adminHints(), action: `<button class="btn" id="d-kz" type="button" data-verify-admin="d-ka">確かめる</button>` })}
       <div id="d-kv" hidden>
         <div class="callout is-info">${icon("shield")}<span>この人を最初の${t("admin")}にします。アバター、ユーザー名、表示名が、伝えたい人のものか確かめてください。ユーザー名は 1 字違いでも別の人に当たります。</span></div>
         <div class="choice is-static">${avatar("星野 琴音", 3, { lg: true, image: SAMPLE_PHOTO })}<div><b class="mono">kotone-dev</b><span>星野 琴音</span><span>GitHub のユーザー ID 5550001</span></div></div>
       </div>
       <div class="callout is-info">${icon("link")}<span>URL は <span class="mono">banmen.ucan-lab.workers.dev/&lt;slug&gt;/</span> になります。作ったあとに出る組織の URL（Google の指名は招待の URL）を、${t("admin")}になる人に伝えてください。</span></div>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" id="d-kb" type="button" data-org-create="d-ka" disabled>作る</button>`),
    // 会員が自分の組織を作る（本番の CreateMyOrganizationDialog。組織の選択の「組織を作る」から開く）。
    // slug の規則、「あとから変えられません」、できあがる URL を欄の下に常に出す。成功したら /<slug> へ移る（見本は移らない）
    createMyOrganization: () => openDialog(`自分の${t("organization")}を作る`,
      `<p>あなたが${t("admin")}になります。ベータの間は無料で、期限はありません。自分で作れるチーム用の${t("organization")}は、1つのアカウントにつき1つまでです。</p>
       <div class="field"><label class="field-label" for="d-ms">URL の名前（slug）</label><input class="input mono" id="d-ms" placeholder="例: sakura-dev" autocomplete="off" spellcheck="false" aria-describedby="d-ms-hint d-ms-url"><span class="field-hint" id="d-ms-hint">英小文字、数字、ハイフンで 2〜40 字。あとから変えられません。</span><span class="field-hint" id="d-ms-url">${t("organization")}の URL は banmen.ucan-lab.workers.dev/&lt;slug&gt;/ になります。</span></div>
       <div class="field"><label class="field-label" for="d-mn">${t("organization")}の名前</label><input class="input" id="d-mn" placeholder="例: さくら開発" autocomplete="organization" aria-describedby="d-mn-hint"><span class="field-hint" id="d-mn-hint">80 字までです。</span></div>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="見本のため、${t("organization")}は作りません">${t("organization")}を作る</button>`),
    // 会員が自分だけで使う組織（自分用）を作る（本番の CreatePersonalOrganizationDialog。組織の選択の「自分用を作る」から開く）。
    // 入れるのは slug だけで、名前は固定の「自分用」。slug の規則、「あとから変えられません」、できあがる URL を欄の下に常に出す。成功したら /<slug> へ移る（見本は移らない）
    createPersonalOrganization: () => openDialog(`自分用の${t("organization")}を作る`,
      `<p>自分だけで使う${t("organization")}を作ります。あなたが${t("admin")}になります。期限はなく無料で使えますが、人を招待したり、${t("admin")}を増やしたりはできません。1つのアカウントにつき1つまでです。</p>
       <div class="field"><label class="field-label" for="d-ps">URL の名前（slug）</label><input class="input mono" id="d-ps" placeholder="例: sakura-dev" autocomplete="off" spellcheck="false" aria-describedby="d-ps-hint d-ps-url"><span class="field-hint" id="d-ps-hint">英小文字、数字、ハイフンで 2〜40 字。あとから変えられません。</span><span class="field-hint" id="d-ps-url">${t("organization")}の URL は banmen.ucan-lab.workers.dev/&lt;slug&gt;/ になります。</span></div>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="見本のため、${t("organization")}は作りません">自分用を作る</button>`),
    // 作った後。組織の URL とコピー、管理者になる人に伝えること
    organizationCreated: () => openDialog(`${t("organization")}を作りました`,
      `<p>Banmen はメールを送りません。${t("admin")}になる人に、次の URL とログインの手段を伝えてください。</p>
       <div class="field"><label class="field-label" for="d-ou">${t("organization")}の URL</label>
         <div class="input-row"><input class="input mono" id="d-ou" value="https://banmen.ucan-lab.workers.dev/sakura-dev/" readonly>
           <button class="btn" type="button" data-toast="URL をコピーしました">${icon("link")}コピー</button></div></div>
       <div class="callout is-info">${icon("check")}<span>GitHub の kotone-dev でログインするよう伝えてください。</span></div>`,
      `<button class="btn is-primary" type="button" data-close-dialog>閉じる</button>`),
    // 管理者の指名し直し。指し方は組織の作成と同じで、GitHub は確かめるまで指名できない。
    // 最初の文は一覧の管理者の状態で変わる（本番の ReassignAdminDialog）。見本は「管理者がいない」の1つを例にする
    reassignAdmin: () => openDialog(`${t("admin")}を指名し直す`,
      `<p class="wrap-anywhere">「くもラボ」には今${t("admin")}がいません。新しい${t("admin")}を、GitHub のユーザー名か Google のメールアドレスで指名します。</p>
       ${loginTarget("d-ra", { title: `${t("admin")}のログインの手段`, hints: reassignHints(), action: `<button class="btn" id="d-rz" type="button" data-verify-admin="d-ra" data-verify-panel="d-rv" data-verify-submit="d-rb">確かめる</button>` })}
       <div id="d-rv" hidden>
         <div class="callout is-info">${icon("shield")}<span>この人を${t("admin")}にします。アバター、ユーザー名、表示名が、伝えたい人のものか確かめてください。ユーザー名は 1 字違いでも別の人に当たります。</span></div>
         <div class="choice is-static">${avatar("星野 琴音", 3, { lg: true, image: SAMPLE_PHOTO })}<div><b class="mono">kotone-dev</b><span>星野 琴音</span><span>GitHub のユーザー ID 5550001</span></div></div>
       </div>
       <p class="field-hint">この${t("organization")}のユーザーでなくてもかまいません。指名しても、運用者はこの${t("organization")}の中を見られるようにはなりません。まだログインしていない前の指名は取り消されます。</p>
       <p class="field-hint">指名は${t("organization")}の変更の履歴に、運用者の操作として残ります。</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" id="d-rb" type="button" data-reassign-admin="d-ra" disabled>指名する</button>`),
    // 指名し直した後（GitHub）。組織の URL とコピー、管理者になる人に伝えること
    adminReassigned: () => openDialog(`${t("admin")}を指名しました`,
      `<p>Banmen はメールを送りません。${t("admin")}になる人に、次の URL とログインの手段を伝えてください。</p>
       <div class="field"><label class="field-label" for="d-ru">${t("organization")}の URL</label>
         <div class="input-row"><input class="input mono" id="d-ru" value="https://banmen.ucan-lab.workers.dev/kumo-lab/" readonly>
           <button class="btn" type="button" data-toast="URL をコピーしました">${icon("link")}コピー</button></div></div>
       <div class="callout is-info">${icon("check")}<span>GitHub の kotone-dev でログインするよう伝えてください。</span></div>`,
      `<button class="btn is-primary" type="button" data-close-dialog>閉じる</button>`),
    // 添付ファイルのプレビュー。画像と動画は画面で見られ、それ以外はダウンロードして開く
    previewFile: (id) => {
      const hit = findFile(id);
      if (!hit) return;
      const f = hit.f;
      openDialog(esc(f.name),
        `<div class="preview">${f.type === "file" ? `<div class="empty" style="border:0">${icon("file")}<b>このファイルは画面では開けません</b><span>ダウンロードして開いてください。</span></div>` : fileArt(f)}</div>
         <dl class="facts"><div><dt>種類</dt><dd>${FILE_KIND[f.type]}</dd></div><div><dt>大きさ</dt><dd class="mono">${f.size}</dd></div><div><dt>上げた人</dt><dd>${avatarOf(f.who)}${esc(user(f.who).name)}</dd></div><div><dt>上げた日時</dt><dd class="mono">${f.at}</dd></div></dl>`,
        `<button class="btn is-quiet is-danger" type="button" data-delete-file="${f.id}">${icon("trash")}消す</button><button class="btn is-primary" type="button" data-toast="ダウンロードを始めました">${icon("download")}ダウンロード</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-wide");
    },
    deleteFile: (id) => {
      const hit = findFile(id);
      if (!hit) return;
      openDialog("添付ファイルを消す",
        `<p>「${esc(hit.f.name)}」を消します。消したファイルは戻せません。</p>
         <p class="field-hint">本文やコメントに差し込んでいた所には「ファイルが見つかりません」と出ます。消したことは変更の履歴に残ります。消せるのは、上げた人と${t("leader")}です。</p>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-danger" type="button" data-confirm-delete-file="${id}">${icon("trash")}消す</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    // 人数と添付ファイルの上限の変更（本番の OrganizationQuotaDialog）。今の上限に合う段階を選んだ状態で開く。
    // 「ほかの値」の欄は、「ほかの値」を選んでいる間だけ出す（data-quota-choice の change）。
    // 添付ファイルと Wiki の今の合計と、上限を上下するときの注意を出す
    changeQuota: () => openDialog("人数と添付ファイルの上限を変える",
      `<p class="wrap-anywhere">「あおば開発」の上限を変えます。今は人数 5&nbsp;人（上限 15&nbsp;人）、添付ファイルと Wiki の合計 ${D.storage.used}&nbsp;GB（上限 30&nbsp;GB）です。</p>
       <div class="field"><span class="field-label" id="d-ql">新しい上限</span>
         <div class="choice-list" role="radiogroup" aria-labelledby="d-ql">
           <label class="choice"><input type="radio" name="d-q" value="small_organization" data-quota-choice checked><div><b>小さい${t("organization")}</b><span>15&nbsp;人・30&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-q" value="standard" data-quota-choice><div><b>標準</b><span>50&nbsp;人・100&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-q" value="other" data-quota-choice><div><b>ほかの値</b><span>51&nbsp;人以上の${t("organization")}のために値を入れます。</span></div></label>
         </div></div>
       <div class="form-row is-start" id="d-qo" hidden>
         <div class="field"><label class="field-label" for="d-qm">人数の上限（人）</label><input class="input" id="d-qm" type="number" min="1" step="1" value="15"></div>
         <div class="field"><label class="field-label" for="d-qg">添付ファイルの上限（GB）</label><input class="input" id="d-qg" type="number" min="1" step="1" value="30"></div>
       </div>
       <p class="field-hint" id="d-qu">今の上限です。別の値を選ぶと変えられます。</p>
       <p class="field-hint">人数を今より小さくしても、今いる人はそのまま残り、上限を下回るまで新しい人の招待と管理者への指名だけを止めます。</p>
       <p class="field-hint">容量の上限を今の合計より小さくすると、合計が下がるまで新しく添付できません。上限を上げて合計が80%を下回ると、次に80%を超えたときに管理者へまた通知します。</p>
       <p class="field-hint">上限の変更は${t("organization")}の変更の履歴に、運用者の操作として残ります。</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" id="d-qs" aria-disabled="true" aria-describedby="d-qu">変える</button>`),
    changeStorage: (trigger) => {
      const d = trigger.dataset;
      const personal = d.storagePersonal === "true";
      const units10 = Number(d.storage10 || 0), units50 = Number(d.storage50 || 0);
      const interval = d.storageInterval || "monthly";
      openDialog("追加容量を変える",
        `<p class="wrap-anywhere">「${esc(d.storageName || "くもラボ")}」の追加容量の口数を変えます。</p>
         <div class="field"><label class="field-label" for="d-storage10">＋10 GB の口数</label><input class="input" id="d-storage10" data-storage-choice data-base="${d.storageBase || 100}" data-current="${d.storageCurrent || 100}" data-used="${d.storageUsed || 0}" data-personal="${personal}" data-contracted="${d.storageContracted !== "false"}" data-initial10="${units10}" data-initial50="${units50}" data-interval="${interval}" type="number" min="0" max="100" step="1" value="${units10}" aria-describedby="d-storage-hint"></div>
         <div class="field"><label class="field-label" for="d-storage50">＋50 GB の口数</label><input class="input" id="d-storage50" data-storage-choice type="number" min="0" max="100" step="1" value="${units50}" aria-describedby="d-storage-hint"></div>
         <p class="field-hint" id="d-storage-hint">それぞれ 0〜100 の整数で入力してください。</p>
         ${personal ? `<div class="field"><span class="field-label" id="d-storage-interval-label">支払いの周期</span><div class="choice-list" role="radiogroup" aria-labelledby="d-storage-interval-label">${[["monthly", "月払い"], ["yearly", "年払い"]].map(([value, label]) => `<label class="choice"><input type="radio" name="d-storage-interval" value="${value}" data-storage-choice ${interval === value ? "checked" : ""}><div><b>${label}</b></div></label>`).join("")}</div></div><p class="field-hint">プランはパーソナルのままです。追加容量の料金だけを請求します。人数とワークスペースの上限は変わりません。</p>` : `<p class="field-hint">追加容量は基本プランと同じ支払いの周期で、まとめて請求します。</p>`}
         <p class="field-hint" id="d-storage-after" role="status"></p>
         <div class="callout is-warn" id="d-storage-lower" hidden>${icon("alert")}<span></span></div>
         <div class="callout is-warn" id="d-storage-over" hidden>${icon("alert")}<span>選んだ上限は今の合計より小さいため、合計が下がるまで新しく添付できなくなります。</span></div>
         ${d.storageSuspended === "true" ? `<p class="field-hint">追加容量を変えても停止したままです。使えるようにするには、続けて再開してください。</p>` : ""}
         <p class="field-hint">変更の履歴に運用者の操作として前後の口数が残ります。</p>`,
        `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" id="d-storage-submit" aria-disabled="true">変える</button>`);
      syncStorageDialog();
    },
    // 本番の OrganizationPlanDialog。通常のプロ契約と、上限を揃えられる旧ビジネス契約を見られる
    changePlan: (trigger) => {
      const legacy = trigger.hasAttribute("data-plan-legacy");
      const currentPlan = legacy ? "business" : "pro";
      const used = legacy ? 28 : 38;
      openDialog("プランを変える",
      `<p class="wrap-anywhere">「くもラボ」のプランを変えます。今は${legacy ? "ビジネス" : "プロ"}・月払いで、人数 ${used}&nbsp;人（上限 50&nbsp;人）、添付ファイルと Wiki の合計 42&nbsp;GB（上限 100&nbsp;GB）です。</p>
       <div class="field"><span class="field-label" id="d-pl">プラン</span>
         <div class="choice-list" role="radiogroup" aria-labelledby="d-pl">
           <label class="choice"><input type="radio" name="d-p" value="small" data-plan-choice><div><b>スモール</b><span>3&nbsp;人・10&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-p" value="team" data-plan-choice><div><b>チーム</b><span>15&nbsp;人・30&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-p" value="business" data-plan-choice ${legacy ? "checked" : ""}><div><b>ビジネス</b><span>30&nbsp;人・100&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-p" value="pro" data-plan-choice ${legacy ? "" : "checked"}><div><b>プロ</b><span>50&nbsp;人・100&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-p" value="custom" data-plan-choice><div><b>個別</b><span>相談して決めた人数と標準の容量</span></div></label>
         </div></div>
       <div class="form-row is-start" id="d-p-custom" hidden>
         <div class="field"><label class="field-label" for="d-p-members">人数の上限（人）</label><input class="input" id="d-p-members" type="number" inputmode="numeric" min="1" max="10000" step="1" value="50" aria-describedby="d-p-members-hint"><span class="field-hint" id="d-p-members-hint">1〜10,000 人の整数で入力してください。</span><span class="field-error" id="d-p-members-error" role="alert" hidden>${icon("alert")}人数の上限は 1〜10,000 の整数で入れてください。</span></div>
         <div class="field"><label class="field-label" for="d-p-size">標準の添付容量（GB）</label><input class="input" id="d-p-size" type="number" inputmode="numeric" min="1" max="102400" step="1" value="100" aria-describedby="d-p-size-hint"><span class="field-hint" id="d-p-size-hint">1〜102,400 GB の整数で入力してください。追加容量の口数は、この標準容量に足します。</span><span class="field-error" id="d-p-size-error" role="alert" hidden>${icon("alert")}添付ファイルの上限は 1〜102,400 の整数（GB）で入れてください。</span></div>
       </div>
       <div class="field"><span class="field-label" id="d-pil">支払いの周期</span>
         <div class="choice-list" role="radiogroup" aria-labelledby="d-pil">
           <label class="choice"><input type="radio" name="d-pi" value="monthly" data-plan-choice checked><div><b>月払い</b></div></label>
           <label class="choice"><input type="radio" name="d-pi" value="yearly" data-plan-choice><div><b>年払い</b></div></label>
         </div></div>
       <p class="field-hint" id="d-pu">今の契約です。別のプランか支払いの周期を選ぶと変えられます。</p>
       <p class="field-hint" id="d-p-invalid" hidden>人数と標準の添付容量を範囲内の整数で入力すると、変更後の上限と超過の注意を確認できます。</p>
       <p class="field-hint" id="d-pa" hidden>変えた後の上限は 50&nbsp;人・100&nbsp;GB です。</p>
       <div class="callout is-warn" id="d-pl2" hidden>${icon("alert")}<span>今の上限（120&nbsp;人・500&nbsp;GB）より下がります。契約を付けると、上限を「人数と容量の上限を変える」で値に戻せなくなります。</span></div>
       <div class="callout is-warn" id="d-p-current-lower" hidden>${icon("alert")}<span>このプランを保存すると、今の上限（50&nbsp;人・100&nbsp;GB）より下がります。</span></div>
       <div class="callout is-warn" id="d-po" hidden>${icon("alert")}<span>今の人数（38&nbsp;人）が、変えた後の上限（15&nbsp;人）を超えます。今いる人はそのまま残り、上限を下回るまで新しい人の招待と管理者への指名だけを止めます。</span></div>
       <div class="callout is-warn" id="d-pq" hidden>${icon("alert")}<span>選んだ上限は今の合計より小さいため、合計が下がるまで新しく添付できなくなります。</span></div>
       <p class="field-hint" id="d-pt" hidden>お試しはここで終わり、期限で止まらなくなります。</p>
       <p class="field-hint" id="d-pp" hidden>停止中の${t("organization")}は、契約しても停止したままです。使えるようにするには、続けて再開してください。</p>
       <p class="field-hint" id="d-pn" hidden>人数と添付ファイルの上限はプランの値になり、「人数と容量の上限を変える」では変えられなくなります。</p>
       <p class="field-hint">プランの変更は${t("organization")}の変更の履歴に、運用者の操作として残ります。</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" id="d-plan-submit" data-plan-current="${currentPlan}" data-plan-used="${used}" aria-disabled="true" aria-describedby="d-pu">変える</button>`);
      syncPlanDialog();
    },
    // 本番の AdminPlanDialog（#1884）。組織の管理者が自分の組織の定額プランと支払いの周期を変える。個別は選べない。
    // 見本はお試し中の未契約の組織（人数 4 人、上限 15 人）で、チーム・月払いを選んだ状態。合計は開いた後に読む
    adminChangePlan: () => openDialog("プランを変える",
      `<p>今は未契約で、人数 4&nbsp;人（上限 15&nbsp;人）です。</p>
       <p class="field-hint" aria-live="polite">添付ファイルと Wiki の合計は 6&nbsp;GB（上限 30&nbsp;GB）です。</p>
       <div class="callout is-info">${icon("check")}<span>ベータの間は、どのプランも無料です。</span></div>
       <div class="field"><span class="field-label" id="d-apl">プラン</span>
         <div class="choice-list" role="radiogroup" aria-labelledby="d-apl">
           <label class="choice"><input type="radio" name="d-ap" value="small"><div><b>スモール</b><span>3&nbsp;人・10&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-ap" value="team" checked><div><b>チーム</b><span>15&nbsp;人・30&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-ap" value="business"><div><b>ビジネス</b><span>30&nbsp;人・100&nbsp;GB</span></div></label>
           <label class="choice"><input type="radio" name="d-ap" value="pro"><div><b>プロ</b><span>50&nbsp;人・100&nbsp;GB</span></div></label>
         </div></div>
       <div class="field"><span class="field-label" id="d-apil">支払いの周期</span>
         <div class="choice-list" role="radiogroup" aria-labelledby="d-apil">
           <label class="choice"><input type="radio" name="d-api" value="monthly" checked><div><b>月払い</b></div></label>
           <label class="choice"><input type="radio" name="d-api" value="yearly"><div><b>年払い</b></div></label>
         </div></div>
       <p class="field-hint">変えた後の上限は 15&nbsp;人・30&nbsp;GB です。</p>
       <p class="field-hint">お試しはここで終わり、期限で止まらなくなります。</p>
       <p class="field-hint">プランの変更は${t("organization")}の変更の履歴に、あなたの操作として残ります。</p>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="プランを変えました">変える</button>`),
    suspendOrganization: () => {
      openDialog(`${t("organization")}を停止する`,
      `<p>ひばり工房を停止します。停止すると誰も入れなくなり、取り込みと日をまたぐ処理も止まります。データは残り、再開すれば元どおりに使えます。</p>
       <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="field-label">停止の理由</legend>
         <div class="choice-list">
           <label class="choice"><input type="radio" name="d-why" checked><div><b>一時的に止める</b><span>支払いの遅れなど。消す予定は立てません。</span></div></label>
           <label class="choice"><input type="radio" name="d-why"><div><b>解約</b><span>停止から 30 日後に、運用の手順でデータをすべて消します。消す予定日の当日までは再開できます。過ぎると、再開も停止の理由の切り替えもできません。</span></div></label>
         </div></fieldset>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-danger" type="button" data-close-dialog data-toast="${t("organization")}を停止しました">停止する</button>`);
      document.querySelector(".dialog-sheet").classList.add("is-danger");
    },
    // 停止中の組織の停止の理由を、再開せずに切り替える。停止した日時は変わらない。今の理由を選んだ状態で開く
    changeSuspension: () => openDialog("停止の理由を変える",
      `<p>ひばり工房の停止の理由を選び直します。停止した日時は変わらず、再開しなくても切り替えられます。</p>
       <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="field-label">停止の理由</legend>
         <div class="choice-list">
           <label class="choice"><input type="radio" name="d-why" checked><div><b>一時的に止める</b><span>消す予定を取り消します。</span></div></label>
           <label class="choice"><input type="radio" name="d-why"><div><b>解約</b><span>切り替えた日から 30 日後に、運用の手順でデータをすべて消します。消す予定日の当日までは再開できます。過ぎると、再開も停止の理由の切り替えもできません。</span></div></label>
         </div></fieldset>`,
      `<button class="btn is-quiet" type="button" data-close-dialog>やめる</button><button class="btn is-primary" type="button" data-close-dialog data-toast="停止の理由を変えました">変える</button>`),
  };

  // ---- AI のアシスタント（パレットと横の欄） ----
  // 上の帯のボタンか Ctrl+K でパレットを開いて頼む。続けて話したいときだけ横の欄へ移す。
  // 読むだけの頼みごとはそのまま答え、変える頼みごとは確認を出し、人が実行を押してから1回で変える。
  // 会話はブラウザの中にだけ持ち、保存しない。見本では例の頼みごとにだけ決まった答えを返す
  const PROVIDER = { claude: "Claude（Anthropic）", openai: "OpenAI" };
  const ASSIST_KEY = /Mac|iPhone|iPad/.test(navigator.platform || "") ? "⌘ K" : "Ctrl K";
  const assist = { open: null, msgs: [], busy: false, opener: null, ctxOff: false };
  const reduceMotion = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // 最初の日の見本には例のストーリーがないので、その例を出さない
  const ASK_EXAMPLES = () => [
    `今の${t("sprint")}で遅れそうな${t("task")}は`,
    D.stories.s2 && `「${D.stories.s2.title}」の${t("task")}を全部今の${t("sprint")}に入れて`,
    `${t("organization")}の人数の上限を 50 人に上げて`,
  ].filter(Boolean);
  // メニューに無い組織の画面（アカウントのメニューから開く画面と、お気に入りの一覧）の名前のキー。本番の breadcrumb.ts の accountScreenKey
  const ACCOUNT_SCREENS = { me: "pageMe", admin: "pageOrgAdmin", favorites: "favorites" };
  // 開いている画面。タスクの詳細を開いていればそのタスク
  function assistContext() {
    if (drawer.id) return `${drawerNoun()}「${esc(drawerItem().title)}」`;
    if (!page) return esc(Object.values(D.workspaces)[0]?.name || "");
    if (ACCOUNT_SCREENS[page.current]) return t(ACCOUNT_SCREENS[page.current]);
    if (page.current === "sprint" && D.sprints.sp14) return esc(sprintLabel("sp14"));
    const p = PAGES.find((x) => Array.isArray(x) && x[0] === page.current);
    const inWs = PAGES.indexOf(p) > PAGES.indexOf("workspace");
    return `${inWs ? `${esc(firstWsName())}の` : ""}${p ? p[2]() : ""}`;
  }
  // 使えないとき（組織で無効、今月の上限）。使えるなら空
  const assistBlockedKind = () => (!D.ai.enabled ? "off" : D.ai.used >= D.ai.limit ? "limit" : null);
  function assistBlocked(kind = assistBlockedKind()) {
    const isAdmin = (D.organizations[0] || {}).admin;
    if (kind === "off") return emptyState("spark", `${t("assistant")}は使えません`,
      `${t("organization")}で AI の機能が有効になっていません。${t("admin")}が${t("organization")}の管理で有効にすると、頼んだ内容と開いている画面のデータを、決めた送る先に送って使えるようになります。`,
      isAdmin ? `<a class="btn is-sm" href="${firstHref("admin.html")}">${t("organization")}の管理を開く</a>` : "");
    if (kind === "limit") return emptyState("spark", "今月の上限に達しました",
      `${t("organization")}の今月の利用が上限（${D.ai.limit} 百万トークン）に達したため、${D.ai.resets} まで止めています。上限は運用者が${t("organization")}ごとに決めています。上げたいときは${t("admin")}に相談してください。`);
    return "";
  }
  function assistSuggest() {
    return `<div class="assist-suggest"><span class="field-hint">例</span>${ASK_EXAMPLES().map((q) =>
      `<button class="assist-example" type="button" data-assist-ask="${esc(q)}">${icon("spark")}<span>${esc(q)}</span></button>`).join("")}
      <span class="field-hint">${t("task")}を読む頼みごとはすぐ答えます。変える頼みごとは、実行する前に何をどう変えるかを見せます。できるのは、あなたが画面でできる操作だけです。</span></div>`;
  }
  // 答えの文は、描くときに言葉を通す関数で持つ（辞書の言葉は描く時点で決まるため）。カタログの見本は文字列でもよい
  const val = (x) => (typeof x === "function" ? x() : x);
  // 1つのやり取り。i は assist.msgs の位置（カタログの見本では null）
  function assistMsg(m, i = null) {
    if (m.role === "user") return `<div class="assist-msg is-user"><p>${esc(m.text)}</p></div>`;
    const all = val(m.text);
    const steps = m.steps.slice(0, m.step + 1).map((s, j) => {
      const done = j < m.step || m.step >= m.steps.length;
      return `<li class="${done ? "is-done" : "is-now"}">${done ? icon("check") : `<span class="assist-spin" aria-hidden="true"></span>`}${val(s)}</li>`;
    }).join("");
    const streaming = m.step >= m.steps.length && m.shown < all.length;
    const finished = m.step >= m.steps.length && !streaming;
    const text = m.step >= m.steps.length ? all.slice(0, m.shown) : "";
    return `<div class="assist-msg is-ai">
      <span class="assist-who">${icon("spark")}${t("assistant")}</span>
      ${steps ? `<ul class="assist-steps">${steps}</ul>` : ""}
      ${text ? `<p class="assist-text">${esc(text)}${streaming ? `<span class="assist-caret" aria-hidden="true"></span>` : ""}</p>` : ""}
      ${finished && m.refs ? `<ul class="assist-refs">${m.refs.map(([id, why]) => `<li><a href="#" data-task="${id}">${titleOf(task(id))}</a>${val(why)}</li>`).join("")}</ul>` : ""}
      ${finished && m.deny ? `<div class="callout is-warn">${icon("shield")}<span>${val(m.deny)}</span></div>` : ""}
      ${finished && m.error ? `<div class="callout is-danger">${icon("alert")}<span>${val(m.error)}</span></div><div class="form-actions"><button class="btn is-sm" type="button" ${i == null ? "" : `data-assist-retry="${i}"`}>${icon("refresh")}もう一度頼む</button></div>` : ""}
      ${finished && m.confirm ? assistConfirm(m.confirm, i) : ""}
    </div>`;
  }
  // 変える前の確認。行は { id, field, from, to, on }。5 件を超えると畳み、残りを開くまで実行できない（見ていない行を変えない）
  const CONFIRM_FOLD = 5;
  function assistConfirm(c, i) {
    const at = (attr, v = i) => (i == null ? "" : `${attr}="${v}"`);
    if (c.state === "cancel") return `<p class="assist-after">やめました。何も変えていません。</p>`;
    if (c.state === "done") return `<div class="assist-after is-done">${icon("check")}<span>${c.rows.filter((r) => r.on).length} 件を変えました。変更の履歴に、あなたの操作として「AI を通した」印付きで残ります。</span></div>`;
    const on = c.rows.filter((r) => r.on).length;
    const folded = c.rows.length > CONFIRM_FOLD && !c.more;
    const rows = folded ? c.rows.slice(0, CONFIRM_FOLD) : c.rows;
    return `<div class="assist-confirm" role="group" aria-label="実行する前の確認">
      <div class="assist-confirm-head">${icon("pen")}<b>実行する前に確かめてください</b><span class="assist-confirm-count">${on} / ${c.rows.length} 件</span></div>
      <ul class="assist-changes">${rows.map((r, j) => `<li><label class="assist-change">
        <input type="checkbox" ${r.on ? "checked" : ""} ${at("data-assist-row", `${i}:${j}`)}>
        <span class="assist-change-main"><span class="assist-change-title">${titleOf(task(r.id))}</span>
          <span class="assist-change-diff">${esc(val(r.field))}<span class="visually-hidden">、今</span><s>${esc(val(r.from))}</s>${icon("chevron")}<span class="visually-hidden">、変えた後</span><b>${esc(val(r.to))}</b></span></span></label></li>`).join("")}</ul>
      ${folded ? `<button class="link-btn" type="button" ${at("data-assist-more")}>残り ${c.rows.length - CONFIRM_FOLD} 件も見る</button>` : ""}
      <p class="field-hint">${val(c.note)} 外した行は変えません。選んだ行はまとめて1回で変え、途中で失敗したらどれも変えません。</p>
      ${folded ? `<p class="field-error">${icon("alert")}残り ${c.rows.length - CONFIRM_FOLD} 件を見てから実行できます。</p>` : on ? "" : `<p class="field-error">${icon("alert")}変える行を1つ以上選んでください。</p>`}
      <div class="assist-confirm-foot"><button class="btn is-quiet" type="button" ${at("data-assist-cancel")}>やめる</button>
        <button class="btn is-primary" type="button" ${at("data-assist-run")} ${on && !folded ? "" : "disabled"}>${on} 件を実行する</button></div>
    </div>`;
  }
  // 見本の答え。頼みごとの言葉で決める。対象は頼んだ時点で決め、文は描くときに作る
  function assistReply(text) {
    const base = { role: "ai", step: 0, shown: 0, text: "" };
    if (/遅れ/.test(text)) {
      const s = D.sprints.sp14;
      if (!s) return { ...base, steps: [() => `進行中の${t("sprint")}を探しています`], text: () => `進行中の${t("sprint")}はありません。` };
      const left = s.days - s.dayIndex;
      const refs = tasksWhere((x) => x.sprint === "sp14" && !x.doneAt).flatMap((x) => {
        const d = dueOf(x);
        if (d && d.date < D.today) return [[x.id, () => `<span class="chip is-danger">${icon("alert")}${t("due")}切れ ${md(d.date)}</span>`]];
        if (x.col === "c1" && (x.pts || 0) >= 3) return [[x.id, () => `<span class="chip is-warn">${icon("clock")}${x.pts} pt で${esc(colName(x))}</span>`]];
        return [];
      });
      return { ...base, steps: [() => `${t("sprint")}「${esc(sprintLabel("sp14"))}」の${t("task")}を読んでいます`, () => `${t("due")}と${t("column")}を確かめています`],
        text: () => (refs.length ? `残り ${left} 日で、気になるのは ${refs.length} 件です。${t("due")}を過ぎたものと、${t("points")}が大きいのにまだ手を付けていないものを挙げました。` : `残り ${left} 日で、遅れそうな${t("task")}は見当たりません。`),
        refs };
    }
    if (/入れて/.test(text)) {
      if (!D.stories.s2) return { ...base, steps: [() => `${t("story")}を探しています`], text: () => `その${t("story")}は見つかりませんでした。` };
      const list = tasksWhere((x) => x.story === "s2" && x.sprint !== "sp14" && !x.doneAt);
      const steps = [() => `${t("story")}「${esc(D.stories.s2.title)}」を探しています`, "変える内容をまとめています"];
      if (!D.sprints.sp14) return { ...base, steps, text: () => `進行中の${t("sprint")}がないので入れられません。` };
      if (!list.length) return { ...base, steps, text: () => `配下の${t("task")}は、もう全部今の${t("sprint")}に入っています。` };
      const pts = sumPts(list);
      return { ...base, steps,
        text: () => `配下の${t("task")} ${list.length} 件を今の${t("sprint")}に入れます。合計 ${pts} pt 増えます。`,
        confirm: { state: "ask", more: false, note: () => `入れた${t("task")}は最初の${t("column")}に置きます。`,
          rows: list.map((x) => {
            const was = x.sprint;
            return { id: x.id, field: () => t("sprint"), from: () => (was ? sprintLabel(was) : t("backlog")), to: () => sprintLabel("sp14"), on: true };
          }) } };
    }
    if (/上限/.test(text)) return { ...base, steps: ["できる操作を確かめています"],
      text: "この操作はできません。",
      deny: () => `人数の上限を変えられるのは運用者だけで、あなたの権限ではできません。上げたいときは、${t("admin")}から運用者に相談してください。` };
    return { ...base, steps: ["頼みごとを読んでいます"], text: "この見本では、例に挙げた頼みごとにだけ答えます。" };
  }
  function assistRoot() {
    let el = document.getElementById("assist-palette");
    if (el) return;
    // 確認のダイアログ（#dialog）より前に置く。重なりの段は同じなので、後ろに置くとパレットから開いた確認がパレットの下に隠れる（本番の Dialog は最前面の <dialog>）
    const dialog = document.getElementById("dialog");
    (dialog || document.body).insertAdjacentHTML(dialog ? "beforebegin" : "beforeend", `
      <div class="assist-palette" id="assist-palette" hidden></div>
      <aside class="assist-panel" id="assist-panel" hidden></aside>`);
  }
  function assistForm(where) {
    const blocked = !!assistBlocked();
    return `<form class="assist-ask" data-assist-form>
      ${icon("spark")}<label class="visually-hidden" for="assist-input-${where}">${t("assistant")}に頼む</label>
      <input class="assist-input" id="assist-input-${where}" autocomplete="off" placeholder="${t("assistant")}に頼む" ${blocked ? "disabled" : ""}>
      <button class="icon-btn" type="submit" aria-label="送る" ${blocked ? "disabled" : ""}>${icon("send")}</button>
    </form>`;
  }
  function assistCtx() {
    if (assistBlocked()) return `<div class="assist-context"></div>`;
    return assist.ctxOff
      ? `<div class="assist-context"><button class="link-btn" type="button" data-assist-ctx>開いている画面を前提にする</button></div>`
      : `<div class="assist-context"><span class="assist-ctx">${icon("board")}<span title="${assistContext()}を見ています">${assistContext()}を見ています</span><button type="button" data-assist-ctx aria-label="開いている画面を前提から外す">${icon("x")}</button></span></div>`;
  }
  function assistThread() {
    return assistBlocked() || (assist.msgs.length ? assist.msgs.map(assistMsg).join("") : assistSuggest());
  }
  // 描き直しても、入力中の文字とフォーカスを残す
  function renderAssist() {
    assistRoot();
    const old = document.querySelector(".assist-input");
    const typed = old ? old.value : "", hadFocus = !!old && document.activeElement === old;
    const pal = document.getElementById("assist-palette"), panel = document.getElementById("assist-panel");
    const sendTo = `送る先: ${PROVIDER[D.ai.provider]}`;
    if (assist.open === "palette") {
      pal.innerHTML = `<div class="assist-sheet" role="dialog" aria-modal="true" aria-label="${t("assistant")}" tabindex="-1">
        ${assistForm("palette")}${assistCtx()}
        <div class="assist-body" data-assist-thread>${assistThread()}</div><p class="visually-hidden" role="status" data-assist-status></p>
        <div class="assist-foot"><span>${sendTo}・会話は保存しません</span>
          ${assist.msgs.length ? `<button class="btn is-sm is-quiet" type="button" data-assist-panel>${icon("panel")}横の欄で続ける</button>` : ""}
          <span><kbd class="kbd">Esc</kbd> 閉じる</span></div></div>`;
      pal.hidden = false;
    } else { pal.hidden = true; pal.innerHTML = ""; }
    if (assist.open === "panel") {
      panel.setAttribute("aria-label", t("assistant"));
      panel.innerHTML = `<div class="assist-panel-head">${icon("spark")}<h2 class="assist-panel-title">${t("assistant")}</h2>
          ${assist.msgs.length ? `<button class="link-btn" type="button" data-assist-clear>会話を消す</button>` : ""}
          <button class="pill" type="button" data-assist-close aria-label="閉じる">${icon("x")}</button></div>
        ${assistCtx()}
        <div class="assist-thread" data-assist-thread>${assistThread()}</div><p class="visually-hidden" role="status" data-assist-status></p>
        ${assistForm("panel")}
        <p class="assist-foot">${sendTo}・会話は保存しません。画面を閉じると消えます</p>`;
      panel.hidden = false;
    } else { panel.hidden = true; panel.innerHTML = ""; }
    document.body.classList.toggle("has-assist", assist.open === "panel");
    const input = document.querySelector(".assist-input");
    if (input && !input.disabled) { input.value = typed; if (hadFocus) input.focus(); }
  }
  // 答えが流れる間は、やり取りの所だけを描き直す（入力中の文字とフォーカスを残す）
  // follow なら下までスクロールする（答えが流れているとき）。チェックの切り替えなどでは位置を保つ
  function renderThread(follow = true) {
    const el = document.querySelector("[data-assist-thread]");
    if (!el) return;
    const top = el.scrollTop;
    el.innerHTML = assistThread();
    el.scrollTop = follow ? el.scrollHeight : top;
  }
  // 使えないときは入力欄が止まっているので、中の案内（なければ欄そのもの）にフォーカスを移す
  function focusAssist() {
    const input = document.querySelector(`#assist-input-${assist.open}`);
    if (input && !input.disabled) { input.focus(); return; }
    const root = assist.open === "palette" ? document.querySelector(".assist-sheet") : document.getElementById("assist-panel");
    (root?.querySelector(".empty a, .empty button") || root?.querySelector("[data-assist-close]") || root)?.focus();
  }
  function openAssist(where = "palette") {
    if (!assist.open) assist.opener = document.activeElement;
    assist.open = where;
    renderAssist();
    focusAssist();
  }
  function closeAssist() {
    if (!assist.open) return false;
    assist.open = null;
    renderAssist();
    if (assist.opener && assist.opener.focus) assist.opener.focus();
    return true;
  }
  // 上の帯の検索。候補は左のメニューの項目（画面の名前）と、ワークスペースの画面では末尾の「バックログで「…」を探す」。
  // 欄は combobox（aria-activedescendant）。↑↓で選び、Enter で移り、Esc で閉じて元の場所へフォーカスを戻す
  const navSearch = {
    active: 0, opener: null, options: [],
    input: () => document.getElementById("nav-search-input"),
    fold: (s) => s.normalize("NFKC").toLowerCase(),
    collect() {
      const q = this.input().value;
      const words = this.fold(q).split(/\s+/).filter(Boolean);
      const links = [...document.querySelectorAll("#app-nav a.nav-item")].map((a) => ({ label: a.querySelector(".nav-item-label").textContent, href: a.getAttribute("href") }));
      const list = links.filter((l) => words.every((w) => this.fold(l.label).includes(w))).map((l, i) => ({ id: `s${i}`, label: l.label, href: l.href }));
      const backlog = links.find((l) => l.href.startsWith("backlog.html"));
      const text = q.trim();
      if (backlog && text) {
        const [path, query = ""] = backlog.href.split("?");
        const params = new URLSearchParams(query); params.set("q", text);
        list.push({ id: "backlog", label: `${t("backlog")}で「${text}」を探す`, href: `${path}?${params}`, backlog: true });
      }
      return list;
    },
    render() {
      const input = this.input(); const ul = document.getElementById("nav-search-list");
      this.options = this.collect();
      this.active = Math.min(this.active, Math.max(this.options.length - 1, 0));
      ul.hidden = false; input.setAttribute("aria-expanded", "true");
      ul.innerHTML = this.options.length
        ? this.options.map((o, i) => `<li id="nav-search-${o.id}" role="option" aria-selected="${i === this.active}" data-nav-search-go="${i}"${o.backlog ? ' class="is-backlog"' : ""}>${esc(o.label)}</li>`).join("")
        : '<li class="nav-search-empty" role="presentation">候補がありません</li>';
      if (this.options[this.active]) input.setAttribute("aria-activedescendant", `nav-search-${this.options[this.active].id}`); else input.removeAttribute("aria-activedescendant");
      document.getElementById("nav-search-status").textContent = this.options.length ? `${this.options.length}件の候補` : "候補がありません";
    },
    // 760px 以下では欄を虫眼鏡のボタンに畳み、押すと見出しの行の下に欄を出す（CSS が data-open で出し分ける。広い幅では欄を常に出す）
    expand(on) {
      document.getElementById("nav-search-box")?.toggleAttribute("data-open", on);
      document.querySelector("[data-nav-search-toggle]")?.setAttribute("aria-expanded", String(on));
    },
    close(restore) {
      const input = this.input(); if (!input) return;
      this.expand(false);
      document.getElementById("nav-search-list").hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant");
      input.value = ""; document.getElementById("nav-search-status").textContent = "";
      // 開いた場所が見えないとき（虫眼鏡から開いた後に広げて虫眼鏡が隠れた）は、欄から外す
      if (restore) { if (this.opener && this.opener.isConnected && this.opener.getClientRects().length) this.opener.focus(); else input.blur(); }
      this.opener = null;
    },
    go(i) { const o = this.options[i]; if (o) { this.close(false); location.href = o.href; } },
    // 欄の中のキー。扱ったら真
    key(ev) {
      if (ev.isComposing || ev.keyCode === 229) return false;
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        if (document.getElementById("nav-search-list").hidden) this.render();
        else if (this.options.length) { this.active = (this.active + (ev.key === "ArrowDown" ? 1 : -1) + this.options.length) % this.options.length; this.render(); }
        return true;
      }
      if (ev.key === "Enter") { if (this.options.length && !document.getElementById("nav-search-list").hidden) { ev.preventDefault(); this.go(this.active); } return true; }
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); this.close(true); return true; }
      return false;
    },
  };
  document.addEventListener("input", (ev) => { if (ev.target.id === "nav-search-input") { navSearch.active = 0; navSearch.render(); } });
  document.addEventListener("focusin", (ev) => {
    if (ev.target.id === "nav-search-input" && document.getElementById("nav-search-list").hidden) navSearch.render();
    // 欄の外へフォーカスが移ったら畳む（Shift+Tab で虫眼鏡へ戻ったときも。マウスで虫眼鏡を押したときは mousedown がフォーカスを止める）
    else if (navSearch.input() && !ev.target.closest(".nav-search")
      && (!document.getElementById("nav-search-list").hidden || document.getElementById("nav-search-box").hasAttribute("data-open"))) navSearch.close(false);
  });
  // 横送りの中の属性のチップ（.attr-chip）は、フォーカスしたら全体が見えるまで送る。一部だけ見えているチップは、ブラウザがフォーカスで送らず、フォーカスの輪が切れるため（本番の AttrChip と同じ）
  document.addEventListener("focusin", (ev) => {
    const chip = ev.target.closest && ev.target.closest(".attr-chip > .chip-btn") && ev.target.closest(".attr-chip");
    if (chip) chip.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  // 開いた欄から虫眼鏡を押してもフォーカスを動かさない（欄の外へのフォーカスで先に畳み、click で開き直すのを防ぐ）
  document.addEventListener("mousedown", (ev) => {
    if (!ev.target.closest) return;
    if (ev.target.closest("[data-nav-search-go]")) ev.preventDefault();
    const toggle = ev.target.closest("[data-nav-search-toggle]");
    if (toggle && toggle.getAttribute("aria-expanded") === "true") ev.preventDefault();
  });
  document.addEventListener("click", (ev) => {
    const toggle = ev.target.closest && ev.target.closest("[data-nav-search-toggle]");
    if (toggle) {
      if (toggle.getAttribute("aria-expanded") === "true") { navSearch.close(false); toggle.focus(); }
      else { navSearch.opener = toggle; navSearch.expand(true); navSearch.input().focus(); navSearch.render(); }
      return;
    }
    const row = ev.target.closest && ev.target.closest("[data-nav-search-go]");
    if (row) navSearch.go(Number(row.dataset.navSearchGo));
    else if (navSearch.input() && !ev.target.closest(".nav-search")) navSearch.close(false);
  });
  function askAssist(text) {
    text = text.trim();
    if (!text || assistBlocked()) return false;
    if (assist.busy) {
      const st = document.querySelector("[data-assist-status]");
      if (st) st.textContent = "前の頼みごとに答えている途中です。答え終わってから送ってください。";
      toast(`${icon("clock")}前の頼みごとに答えている途中です`);
      return false;
    }
    const m = assistReply(text);
    assist.msgs.push({ role: "user", text }, m);
    assist.busy = true;
    renderThread();
    const finish = () => {
      assist.busy = false; renderAssist();
      const st = document.querySelector("[data-assist-status]");
      if (st) st.textContent = `${t("assistant")}: ${val(m.text)}`;
      document.querySelector(`#assist-input-${assist.open}`)?.focus();
    };
    if (reduceMotion()) { m.step = m.steps.length; m.shown = Infinity; finish(); return true; }
    const tick = () => {
      if (!assist.msgs.includes(m)) { assist.busy = false; return; }
      if (m.step < m.steps.length) { m.step += 1; renderThread(); setTimeout(tick, m.step < m.steps.length ? 650 : 200); return; }
      if (m.shown < val(m.text).length) { m.shown += 3; renderThread(); setTimeout(tick, 28); return; }
      m.shown = Infinity;
      finish();
    };
    setTimeout(tick, 650);
    return true;
  }
  function runAssist(i) {
    const c = assist.msgs[i].confirm;
    const rows = c.rows.filter((r) => r.on);
    if (c.state !== "ask" || !rows.length) return;
    rows.forEach((r) => { const x = task(r.id); x.sprint = "sp14"; x.col = "c1"; });
    c.state = "done";
    redrawAll(); renderThread(false);
    toast(`${icon("check")}${rows.length} 件を${t("sprint")}「${esc(sprintLabel("sp14"))}」に入れました`);
    document.querySelector(`#assist-input-${assist.open}`)?.focus();
  }
  // パレットを開ける画面か。画面の見本（運用者の画面を除く）とカタログで開く。ログインと組織の選択では開かない
  let assistOnCatalog = false;
  const assistAllowed = () => (page ? !page.operator : assistOnCatalog);

  // ---- 画面の枠 ----
  // [id, アイコン, 名前, ファイル, 件数]。文字列だけの行は見出し
  function favoriteButtonHtml(marked = false, disabled = false, busy = false) {
    return `<button class="favorite-mark" type="button" aria-pressed="${marked}" aria-disabled="${disabled}" aria-busy="${busy}" aria-label="${t("favoriteAdd")}" title="${t(marked ? "favoriteRemove" : "favoriteAdd")}" data-favorite-demo>${icon("star")}</button>`;
  }
  function favoritesNavHtml(items = []) {
    if (!items.length) return "";
    return `<div class="nav-favorites"><div class="nav-group"><span class="nav-group-label">${t("favorites")}</span></div>${items.map((item) => `<a class="nav-item" href="${esc(item.href)}" title="${esc(item.title)}">${icon(item.icon)}<span class="nav-item-label">${esc(item.title)}</span></a>`).join("")}</div>`;
  }
  // 背景での更新中は追加の読み込み表示をせず、直前の状態と操作を保つ。
  function favoriteBackgroundHtml() {
    return `<span class="favorite-control" data-favorite-background-demo>${favoriteButtonHtml(true)}<span class="field-hint" role="status"></span></span>`;
  }
  // 初回取得失敗→再試行中→再失敗→再試行→成功を、同じ領域で確かめる見本。
  function favoriteRetryHtml(available = false) {
    return `<span class="favorite-control" data-favorite-retry-demo data-available="${available}">
      ${favoriteButtonHtml(available, !available)}
      <span class="field-error">${t("favoriteLoadFailed")}</span>
      <button class="btn is-sm" type="button" aria-disabled="false" data-favorite-retry>${t("retry")}</button>
      <span class="field-hint" role="status"></span>
    </span>`;
  }
  const PAGES = [
    "organization",
    ["today", "house", () => t("pageToday"), "today.html"],
    ["my-gantt", "calendar", () => "自分のガント", "gantt.html?view=personal"],
    ["notifications", "bell", () => "通知", "notifications.html", 3],
    ["orgwiki", "file", () => t("orgWiki").replace("{organization}", esc(orgName(D.organizations.find((k) => k.slug === D.organization) || D.organizations[0]))), "wiki.html?scope=organization"],
    "workspace",
    ["inbox", "inbox", () => t("inbox"), "inbox.html", 4],
    ["backlog", "board", () => t("backlog"), "backlog.html"],
    ["sprint", "columns", () => t("board"), "sprint.html"],
    ["plan", "calendar", () => t("plan"), "plan.html"],
    ["gantt", "calendar", () => t("ganttTab"), "gantt.html"],
    ["epic", "flag", () => t("epic"), "epic.html"],
    ["wiki", "file", () => "Wiki", "wiki.html"],
    "記録",
    ["capacity", "trend", () => t("capacity"), "capacity.html"],
    ["records", "check", () => "完了の記録", "records.html"],
    ["archive", "archive", () => t("archive"), "archive.html"],
    "管理",
    ["connection", "link", () => t("connection"), "connections.html"],
    ["members", "users", () => "メンバー", "members.html"],
    ["settings", "gear", () => "設定", "settings.html"],
    ["history", "clock", () => "変更の履歴", "history.html"],
  ];
  // ワークスペースの中の画面へのリンク（今のワークスペースを付ける）
  const workspaceHref = (href) => `${firstHref(href)}${firstHref(href).includes("?") ? "&" : "?"}workspace=${encodeURIComponent(D.workspace)}`;
  function navHtml(current, pages) {
    // ワークスペースがまだない管理者には、ワークスペースの中の画面を出さない
    const cut = Object.keys(D.workspaces).length ? pages.length : pages.indexOf("workspace");
    return pages.slice(0, cut < 0 ? pages.length : cut).map((p) => {
      const inWs = PAGES.indexOf(p) > PAGES.indexOf("workspace");
      // 左のメニューにも760px 以下の浮きメニューにも、ワークスペースの機能の項目と「記録」「管理」の見出しを出さない（本番の NavMenu。#1514、#1516）。
      // 機能はどの幅でもワークスペースの画面の上のタブ（workspaceTabsHtml。入りきらないものは「その他」）で移る
      if (inWs) return "";
      // 組織の切り替えは、メニューの外（上の帯の右）の orgMenuHtml
      if (p === "organization") return "";
      if (p === "workspace") return workspaceListHtml();
      if (typeof p === "string") return `<div class="nav-group"><span class="nav-group-label">${p}</span></div>`;
      const [id, ic, label, href, badge] = p;
      const target = firstHref(href);
      return `<a class="nav-item${id === "orgwiki" ? " is-wrapping" : ""}" href="${target}" ${current === id ? 'aria-current="page"' : ""}>${icon(ic)}<span class="nav-item-label">${label()}</span>${badge && !first ? `<span class="nav-badge">${badge}</span>` : ""}</a>`;
    }).join("");
  }
  // ワークスペースの画面の上のタブ（どの幅でも出す。本番の WorkspaceTabs.svelte と同じ並びと印。g b・g s の見えない案内は本番だけ）。本番に画面のある機能だけを、本番と同じ並びで出す。
  // 設定は対象のリーダーと管理者にだけ出す（見本の「最初の日・一般」では出さない）。見本だけの画面（エピック、積載量、記録など）ではどれも選ばない。
  // 幅が足りなければ、入るだけを前から並べ、残りを「その他 <件数>」にまとめる（fitRouteTabs。data-fit の nav に掛かる）
  const WORKSPACE_TABS = ["inbox", "backlog", "sprint", "plan", "gantt", "wiki", "connection", "members", "settings"];
  function workspaceTabsHtml(current) {
    // タスクのページ全体（task.html。枠はバックログの見本で組む）では、本番と同じくどのタブも選ばない
    if (location.pathname.endsWith("/task.html")) current = null;
    const leader = D.workspaces[D.workspace]?.role !== "member";
    const tabs = WORKSPACE_TABS.filter((id) => id !== "settings" || leader).map((id) => PAGES.find((p) => Array.isArray(p) && p[0] === id));
    return `<nav class="route-tabs" data-fit aria-label="${t("workspace")}の画面">${tabs.map(([id, , label, href]) => `<a class="route-tab" href="${workspaceHref(href)}" data-label="${esc(label())}" ${current === id ? 'aria-current="page"' : ""}>${label()}</a>`).join("")}</nav>`;
  }
  // 入りきらないタブを「その他」にまとめる（本番の src/lib/tab-fit.ts の fitTabCount と同じ計算。scripts/design-parity.test.ts が突き合わせる）。
  // widths は各タブの幅、available は帯の幅、moreWidth は「その他」のボタンの幅。全部入れば全部、入らなければボタンの分を空けて入るだけを前から残す
  function fitTabCount(widths, available, gap, moreWidth) {
    if (!Number.isFinite(available) || available <= 0) return widths.length;
    const total = widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, widths.length - 1);
    if (total <= available) return widths.length;
    let used = moreWidth;
    let count = 0;
    for (const width of widths) {
      used += gap + width;
      if (used > available) break;
      count += 1;
    }
    return count;
  }
  // data-fit の nav を組み直す。元のタブは最初の組み直しで覚え、幅が変わるたびに測り直す。
  // 一覧は押すと開き、Esc、外を押す、項目を押す、Tab で外へ出ると閉じる（閉じたときにフォーカスが中にあれば、ボタンへ戻す。本番の SwitcherMenu と同じ）
  const routeTabsState = new WeakMap();
  const routeTabsNavs = new Set();
  function routeTabsRender(nav, st, focusButton) {
    const shown = st.tabs.slice(0, st.count);
    const rest = st.tabs.slice(st.count);
    const link = (tab) => `<a class="route-tab" href="${esc(tab.href)}" data-label="${esc(tab.label)}"${tab.current ? ' aria-current="page"' : ""}>${esc(tab.label)}</a>`;
    const more = rest.length === 0 ? "" : `<div class="route-tab-more"><button class="route-tab" type="button" data-label="${t("workspaceTabsMore")} ${rest.length}"${rest.some((tab) => tab.current) ? ' data-current="true"' : ""} aria-expanded="${st.open}" aria-controls="${st.id}"${rest.some((tab) => tab.current) ? ` aria-label="${esc(t("workspaceTabsMoreCurrent").replace("{more}", t("workspaceTabsMore")).replace("{count}", rest.length))}"` : ""} data-route-tabs-more>${t("workspaceTabsMore")} <span class="route-tab-count">${rest.length}</span>${icon("chevron")}</button><ul class="route-tabs-more-list" id="${st.id}" aria-label="${esc(t("workspaceTabsMoreList").replace("{workspace}", t("workspace")))}" ${st.open ? "" : "hidden"}>${rest.map((tab) => `<li><a href="${esc(tab.href)}"${tab.current ? ' aria-current="page"' : ""}><span class="route-tabs-more-name">${esc(tab.label)}</span>${tab.current ? icon("check") : ""}</a></li>`).join("")}</ul></div>`;
    nav.innerHTML = shown.map(link).join("") + more;
    if (focusButton) nav.querySelector("[data-route-tabs-more]")?.focus();
  }
  function fitRouteTabs(nav) {
    let st = routeTabsState.get(nav);
    if (!st) {
      st = { id: `route-tabs-more-${routeTabsNavs.size}-${Math.random().toString(36).slice(2, 6)}`, open: false, count: null, tabs: [...nav.querySelectorAll(":scope > .route-tab")].map((a) => ({ href: a.getAttribute("href"), label: a.dataset.label, current: a.getAttribute("aria-current") === "page" })) };
      routeTabsState.set(nav, st);
      routeTabsNavs.add(nav);
      new ResizeObserver(() => fitRouteTabs(nav)).observe(nav);
    }
    // 全部のタブと、全部をまとめた件数のボタンを見えない並びに置いて幅を測る（本番の WorkspaceTabs の measurer と同じ）
    const measurer = document.createElement("div");
    measurer.className = "route-tabs-measure";
    measurer.setAttribute("aria-hidden", "true");
    measurer.innerHTML = st.tabs.map((tab) => `<span class="route-tab-probe" data-measure-tab data-label="${esc(tab.label)}">${esc(tab.label)}</span>`).join("") + `<span class="route-tab-probe" data-measure-more data-label="${t("workspaceTabsMore")} ${st.tabs.length}">${t("workspaceTabsMore")} <span class="route-tab-count">${st.tabs.length}</span>${icon("chevron")}</span>`;
    nav.append(measurer);
    const gap = Number.parseFloat(getComputedStyle(measurer).columnGap) || 0;
    const widths = [...measurer.querySelectorAll("[data-measure-tab]")].map((el) => el.getBoundingClientRect().width);
    const moreWidth = measurer.querySelector("[data-measure-more]").getBoundingClientRect().width;
    measurer.remove();
    const count = fitTabCount(widths, nav.clientWidth, gap, moreWidth);
    if (count === st.count) return;
    st.count = count;
    if (count === st.tabs.length) st.open = false;
    routeTabsRender(nav, st, false);
  }
  function closeRouteTabs(nav, st) {
    if (!st.open) return;
    const inside = nav.contains(document.activeElement) && document.activeElement !== nav;
    st.open = false;
    routeTabsRender(nav, st, inside);
  }
  document.addEventListener("click", (ev) => {
    const button = ev.target.closest?.("[data-route-tabs-more]");
    for (const nav of routeTabsNavs) {
      const st = routeTabsState.get(nav);
      if (button && nav.contains(button)) {
        st.open = !st.open;
        routeTabsRender(nav, st, true);
      } else if (st.open && !(ev.target instanceof Node && nav.querySelector(".route-tab-more")?.contains(ev.target))) closeRouteTabs(nav, st);
    }
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || ev.isComposing) return;
    for (const nav of routeTabsNavs) {
      const st = routeTabsState.get(nav);
      if (st.open) { ev.preventDefault(); ev.stopPropagation(); closeRouteTabs(nav, st); }
    }
  });
  document.addEventListener("focusout", (ev) => {
    const next = ev.relatedTarget;
    for (const nav of routeTabsNavs) {
      const st = routeTabsState.get(nav);
      if (st.open && next instanceof Node && !nav.querySelector(".route-tab-more")?.contains(next)) { st.open = false; routeTabsRender(nav, st, false); }
    }
  });
  // 見本は innerHTML で画面を組み直すので、まだ掛けていない data-fit の nav が入ったら掛ける。掛けた後の測り直しは nav の ResizeObserver が受け持つ
  // （測る並びを足し引きする変更で、ここがまた走らないよう、掛けていないものだけを見る）
  function fitAllRouteTabs() {
    for (const nav of [...routeTabsNavs]) if (!nav.isConnected) routeTabsNavs.delete(nav);
    document.querySelectorAll("nav.route-tabs[data-fit]").forEach((nav) => { if (!routeTabsState.has(nav)) fitRouteTabs(nav); });
  }
  new MutationObserver(fitAllRouteTabs).observe(document.documentElement, { childList: true, subtree: true });
  // 全画面の起票の見本。属性は横に送り、種類を替えても題と本文を保つ。
  // 本番の CreateSheet も行と同じ AttrChip を使うので、包み（.attr-chip）と山形を付ける。ポイントは等幅の書体（.is-points）
  function createSheetChip(label, values, points = false) {
    return `<span class="row-menu attr-chip${points ? " is-points" : ""}"><button class="chip chip-btn is-unset" type="button" data-row-menu data-create-chip="${esc(label)}" aria-label="${esc(label)}: 未設定" aria-haspopup="menu" aria-expanded="false"><span class="chip-text">${esc(label)}</span>${icon("chevron")}</button><ul class="account-menu-list row-menu-list" role="menu" aria-label="${esc(label)}を選ぶ" hidden>${["なし", ...values].map((text, index) => `<li role="none"><button class="menu-item" type="button" role="menuitemradio" aria-checked="${index === 0}" data-create-option>${esc(text)}</button></li>`).join("")}</ul></span>`;
  }
  // 本文の下の書式ボタン（本番の MarkdownEditor の toolbar）。起票シートと Wiki の編集で使う。
  // 押すと、同じ .markdown-editor の中の textarea を書き換える（下の document の click）
  function markdownToolbarHtml(disabled = false) {
    return `<div class="markdown-toolbar" role="group" aria-label="${t("markdownToolbar")}">${[["bullet", "slashBullet", "list-bullet"], ["todo", "slashTodo", "list-check"], ["code", "slashCode", "code"], ["quote", "slashQuote", "quote"]].map(([key, label, mark]) => `<button class="pill" type="button" data-markdown-format="${key}" aria-label="${t(label)}" title="${t(label)}" ${disabled ? "disabled" : ""}>${icon(mark)}</button>`).join("")}</div>`;
  }
  // ボタンを押しても本文からフォーカスを外さない
  document.addEventListener("pointerdown", (event) => { if (event.target.closest?.("[data-markdown-format]")) event.preventDefault(); });
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-markdown-format]");
    const body = button?.closest(".markdown-editor")?.querySelector("textarea");
    if (!body || body.readOnly) return;
    const edit = toolbarEdit(body.value, body.selectionStart, body.selectionEnd, button.dataset.markdownFormat);
    body.setRangeText(edit.text, edit.start, edit.end, "end");
    body.focus(); body.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    body.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // 本番の markdown-toolbar.ts と同じ行単位の書き換え。
  function toolbarEdit(value, from, to, format) {
      const start = from === 0 ? 0 : value.lastIndexOf('\n', from - 1) + 1;
      const last = to > from && value[to - 1] === '\n' ? to - 1 : to;
      const next = value.indexOf('\n', last);
      const end = next < 0 ? value.length : next;
      if (format === 'code')
          return codeEdit(value, start, end, from, to);
      const prefix = format === 'bullet' ? '- ' : format === 'todo' ? '- [ ] ' : '> ';
      const pattern = format === 'bullet' ? /^- (?!\[[ xX]\] )/u : format === 'todo' ? /^- \[[ xX]\] /u : /^> /u;
      const lines = value.slice(start, end).split('\n');
      const remove = lines.every((line) => pattern.test(line.replace(/^[ \t]*/u, '')));
      const changes = [];
      let offset = start;
      const text = lines.map((line) => {
          const indent = /^[ \t]*/u.exec(line)?.[0] ?? '';
          const content = line.slice(indent.length);
          const match = pattern.exec(content);
          const removed = remove ? match?.[0].length ?? 0 : 0;
          const added = !remove && !match ? prefix : '';
          changes.push({ at: offset + indent.length, removed, added: added.length });
          offset += line.length + 1;
          return indent + added + content.slice(removed);
      }).join('\n');
      const move = (position) => position + changes.reduce((delta, change) => position < change.at ? delta : delta + change.added - Math.min(change.removed, position - change.at), 0);
      return { start, end, text, selectionStart: move(from), selectionEnd: move(to) };
  }
  function codeEdit(value, start, end, from, to) {
      const blocks = [];
      let open = null;
      let offset = 0;
      for (const line of value.split('\n')) {
          const match = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line);
          if (match) {
              const mark = match[1];
              const info = match[2];
              if (open === null) {
                  if (!(mark[0] === '`' && info.includes('`')))
                      open = { start: offset, end: offset + line.length, mark };
              }
              else if (mark[0] === open.mark[0] && mark.length >= open.mark.length && info.trim() === '') {
                  const contentStart = open.end + 1;
                  blocks.push({ start: open.start, end: offset + line.length, contentStart, contentEnd: Math.max(contentStart, offset - 1) });
                  open = null;
              }
          }
          offset += line.length + 1;
      }
      // 閉じの無い囲みも Markdown では末尾までコード。内側に新しい囲みを重ねない。
      if (open)
          blocks.push({ start: open.start, end: value.length, contentStart: Math.min(value.length, open.end + 1), contentEnd: value.length });
      const block = blocks.find((entry) => from >= entry.start && to <= entry.end);
      if (block) {
          const move = (position) => block.start + Math.max(0, Math.min(position - block.contentStart, block.contentEnd - block.contentStart));
          return { start: block.start, end: block.end, text: value.slice(block.contentStart, block.contentEnd), selectionStart: move(from), selectionEnd: move(to) };
      }
      // 囲みの内外にまたがる選択はブロック全体へ広げ、既存の開始・終了を分断しない。
      for (const entry of blocks) {
          if (start < entry.end && end > entry.start) {
              start = Math.min(start, entry.start);
              end = Math.max(end, entry.end);
          }
      }
      const content = value.slice(start, end);
      const longest = Math.max(2, ...Array.from(content.matchAll(/`+/gu), (match) => match[0].length));
      const fence = '`'.repeat(longest + 1);
      return {
          start, end, text: `${fence}\n${content}\n${fence}`,
          selectionStart: from + fence.length + 1,
          selectionEnd: to + fence.length + 1,
      };
  }

  function createSheetHtml(state = "ready") {
    const sending = state === "sending";
    return `<dialog class="create-sheet" aria-label="${t("createSheet")}" data-create-sheet>
      <form class="create-sheet-form">
        <header class="create-sheet-head">
          <button class="icon-btn" type="button" aria-label="${t("close")}" data-create-close>${icon("x")}</button>
          <div class="create-sheet-kind" role="group" aria-label="${t("createKind")}">
            <button class="btn is-sm is-on" type="button" aria-pressed="true" data-create-kind="task">${t("task")}</button>
            <button class="btn is-sm" type="button" aria-pressed="false" data-create-kind="story">${t("story")}</button>
          </div>
          <button class="btn is-primary create-sheet-submit" type="submit" aria-label="${t("storyCreateSubmit")}" aria-disabled="true" aria-describedby="create-sheet-reason">${icon("up")}</button>
        </header>
        <div class="create-sheet-body">
          ${state === "error" ? `<p class="callout is-danger" role="alert">${t("createSheetFailed")}</p>` : ""}
          ${state === "loading" ? `<p role="status">${t("loading")}</p>` : ""}
          ${sending ? `<p role="status">${t("storyCreating")}</p>` : ""}
          <p class="muted" id="create-sheet-reason">${t("taskTitleRequired")}</p>
          <div class="field"><label class="field-label" for="create-sheet-title">${t("fieldTitle")}</label><input class="input create-sheet-title" id="create-sheet-title" name="title" placeholder="${t("taskTitlePlaceholder")}"><span class="field-hint" id="create-story-title-hint" hidden>${esc(storyTitleHint(false))}</span></div>
          <div class="field"><label class="field-label" for="sample-create-body">${t("fieldBody")}</label><div class="markdown-editor"><div class="slash-wrap"><textarea class="textarea" id="sample-create-body" name="body" ${sending ? "readonly" : ""}></textarea></div>${markdownToolbarHtml(sending)}</div></div>
          <div class="create-sheet-attrs" data-create-task>
            ${createSheetChip(t("taskParent").replace("{story}", t("story")), ["架空の親ストーリー"])}
            ${createSheetChip(t("assignee"), ["架空の担当"])}
            ${createSheetChip(t("points"), [0,1,2,3,5,8,13].map(String), true)}
          </div>
          <div class="create-sheet-attrs" data-create-story hidden>
            ${createSheetChip(t("epic"), ["架空のエピック"])}
            <span class="row-menu attr-chip"><button class="chip chip-btn is-unset" type="button" data-row-menu aria-haspopup="dialog" aria-expanded="false" aria-label="${t("due")}: 未設定"><span class="chip-text">${t("due")}</span>${icon("chevron")}</button><div class="account-menu-list row-menu-list attr-panel" role="dialog" aria-label="${t("due")}" hidden><label class="field"><span class="field-label">${t("due")}</span><input class="input" type="date" data-create-due></label><button class="btn" type="button" data-create-due-clear>${t("dueClear")}</button><button class="btn" type="button" data-create-due-close>${t("close")}</button></div></span>
          </div>
        </div>
      </form>
    </dialog>`;
  }
  document.addEventListener("click", (event) => {
    const opener = event.target.closest("[data-create-sheet-open]");
    if (!opener) return;
    document.querySelector("[data-create-sheet]")?.remove();
    const state = new URLSearchParams(location.search).get("state") || "ready";
    document.body.insertAdjacentHTML("beforeend", createSheetHtml(state));
    const sheet = document.querySelector("[data-create-sheet]");
    const title = sheet.querySelector('[name="title"]');
    const body = sheet.querySelector('[name="body"]');
    let kind = "task";
    const finish = () => { sheet.close(); sheet.remove(); opener.focus(); };
    const close = () => {
      if (state === "sending") return;
      if (!title.value && !body.value) return finish();
      const confirm = document.createElement("dialog");
      confirm.className = "dialog";
      confirm.setAttribute("aria-label", t("discardTitle"));
      confirm.innerHTML = `<div class="dialog-sheet"><div class="dialog-head"><h2>${t("discardTitle")}</h2></div><div class="dialog-body"><p>${t("discardText")}</p></div><div class="dialog-foot"><button class="btn is-primary" data-keep>${t("discardKeep")}</button><button class="btn" data-discard>${t("discardConfirm")}</button></div></div>`;
      document.body.append(confirm);
      confirm.querySelector("[data-keep]").onclick = () => { confirm.close(); confirm.remove(); };
      confirm.querySelector("[data-discard]").onclick = () => { confirm.close(); confirm.remove(); finish(); };
      confirm.oncancel = () => { confirm.remove(); };
      confirm.showModal(); confirm.querySelector("[data-keep]").focus();
    };
    sheet.addEventListener("click", event => {
      const due = sheet.querySelector("[data-create-due]");
      if (event.target.closest("[data-create-due-clear]")) { due.value = ""; due.dispatchEvent(new Event("change")); }
      if (event.target.closest("[data-create-due-close], [data-create-due-clear]")) {
        const panel = due.closest(".attr-panel"); panel.hidden = true;
        const button = panel.parentElement.querySelector("[data-row-menu]"); button.setAttribute("aria-expanded", "false"); button.focus();
      }
      const option = event.target.closest("[data-create-option]");
      if (!option) return;
      const root = option.closest(".row-menu");
      const button = root.querySelector("[data-create-chip]");
      const text = option.textContent;
      button.querySelector(".chip-text").textContent = text === "なし" ? button.dataset.createChip : text;
      button.classList.toggle("is-unset", text === "なし");
      button.setAttribute("aria-label", `${button.dataset.createChip}: ${text}`);
      root.querySelectorAll("[data-create-option]").forEach(item => item.setAttribute("aria-checked", String(item === option)));
    });
    sheet.querySelector("[data-create-due]").onchange = event => {
      const button = event.target.closest(".row-menu").querySelector("[data-row-menu]");
      button.querySelector(".chip-text").textContent = event.target.value || t("due");
      button.classList.toggle("is-unset", !event.target.value);
      button.setAttribute("aria-label", `${t("due")}: ${event.target.value || "未設定"}`);
    };
    sheet.querySelector("[data-create-close]").onclick = close;
    sheet.oncancel = (event) => { event.preventDefault(); close(); };
    title.oninput = () => {
      const empty = !title.value.trim();
      sheet.querySelector('[type="submit"]').setAttribute("aria-disabled", String(empty));
      sheet.querySelector("#create-sheet-reason").hidden = !empty;
    };
    sheet.querySelectorAll("[data-create-kind]").forEach(button => button.onclick = () => {
      if (state === "sending") return;
      kind = button.dataset.createKind;
      const hint = sheet.querySelector("#create-story-title-hint");
      title.placeholder = t(kind === "story" ? "storyTitleExample" : "taskTitlePlaceholder");
      hint.hidden = kind !== "story";
      if (kind === "story") title.setAttribute("aria-describedby", hint.id);
      else title.removeAttribute("aria-describedby");
      sheet.querySelectorAll("[data-create-kind]").forEach(item => {
        item.setAttribute("aria-pressed", String(item === button)); item.classList.toggle("is-on", item === button);
      });
      sheet.querySelector("[data-create-task]").hidden = kind !== "task";
      sheet.querySelector("[data-create-story]").hidden = kind !== "story";
    });
    sheet.querySelector("form").onsubmit = (event) => {
      event.preventDefault(); if (state === "sending" || !title.value.trim()) return;
      const name = title.value.trim(); finish(); toast(esc(t("createSheetCreated").replace("{kind}", t(kind)).replace("{title}", name)));
    };
    if (state === "sending") {
      title.value = "書きかけの題"; title.readOnly = true;
      sheet.querySelectorAll("[data-create-kind]").forEach(button => button.disabled = true);
      sheet.querySelector('[type="submit"]').setAttribute("aria-label", t("storyCreating"));
    }
    sheet.showModal(); title.focus();
  });
  function mobileTabsHtml(current, { live = true } = {}) {
    const tabs = [["today", "house", "pageToday", "today.html"], ["favorites", "star", "favorites", "favorites.html"],
      ...(Object.keys(D.workspaces).length ? [["backlog", "board", "backlog", `backlog.html?workspace=${encodeURIComponent(D.workspace)}`]] : [])];
    return `<div class="mobile-navigation"><nav class="mobile-tabs" aria-label="${t("mobileTabs")}">${tabs.map(([id, ic, key, href]) => `<a class="mobile-tab" href="${firstHref(href)}" aria-label="${t(key)}" ${current === id ? 'aria-current="page" data-selected' : ""}>${icon(ic)}<span class="mobile-tab-label">${t(key)}</span></a>`).join("")}<button class="mobile-tab" type="button" aria-label="${t("mobileMenu")}" aria-haspopup="dialog" aria-expanded="false" ${live ? 'data-mobile-menu-open aria-controls="mobile-menu"' : ""}><span class="mobile-menu-arrows" aria-hidden="true">${icon("chevron")}${icon("chevron")}</span><span class="mobile-tab-label">${t("menu")}</span></button></nav><div class="mobile-create-slot">${Object.keys(D.workspaces).length > 0 ? `<button class="mobile-create" type="button" aria-label="${t("createSheet")}" data-create-sheet-open>${icon("plus")}</button>` : ""}</div></div>`;
  }
  // 中身を複製せず、狭い幅では同じ組織切り替えと nav をダイアログに移す。
  // 広い幅に戻すときは、組織切り替えを上の帯のアカウントの前へ、nav を左のメニューへ戻す（本番の AppShell と同じ位置）
  function syncMobileMenu() {
    const dialog = document.getElementById("mobile-menu");
    if (!dialog) return;
    const narrow = window.matchMedia("(max-width: 760px)").matches;
    if (!narrow && dialog.open) closeMobileMenu();
    const sheet = document.querySelector(".mobile-menu-sheet");
    const org = document.getElementById("org-menu-slot");
    const nav = document.getElementById("app-nav");
    if (narrow) {
      // 末尾の操作（フィードバックを送る）より前に入れ、ナビの後ろに操作が来る並びを保つ
      const foot = sheet.querySelector(":scope > .mobile-menu-foot");
      for (const node of [org, nav]) if (node && node.parentElement !== sheet) foot ? foot.before(node) : sheet.append(node);
      return;
    }
    // アカウントが見出しから帯へまだ戻っていないとき（幅を広げた直後）は帯の末尾に置き、後から戻るアカウントがその右に付く
    const bar = document.querySelector(".topbar");
    const account = bar?.querySelector(":scope > #account-menu-slot");
    if (org && account) { if (org.nextElementSibling !== account) account.before(org); }
    else if (org && bar && org.parentElement !== bar) bar.append(org);
    const body = document.querySelector(".binding-body");
    if (nav && nav.parentElement !== body) body.prepend(nav);
  }
  function closeMobileMenu() {
    document.getElementById("mobile-menu")?.close();
    const button = document.querySelector("[data-mobile-menu-open]");
    button?.setAttribute("aria-expanded", "false");
    button?.focus();
  }
  window.addEventListener("resize", syncMobileMenu);
  document.addEventListener("click", (event) => {
    const dialog = document.getElementById("mobile-menu");
    if (!dialog) return;
    if (event.target.closest("[data-mobile-menu-open]")) {
      dialog.showModal();
      document.querySelector("[data-mobile-menu-open]").setAttribute("aria-expanded", "true");
    } else if (event.target.closest("[data-mobile-menu-close]") || (dialog.open && event.target.closest(".mobile-menu a[href], .mobile-menu [data-dialog]"))) closeMobileMenu();
  });
  // 組織の切り替え。開閉するメニューで、中は各組織へのリンクと、組織の選択の画面へ戻るリンクと、最後に「組織を作る」（ダイアログを開く）。
  // 戻るリンク「ダッシュボード」は、組織の数や招待によらず出す。
  // 「組織を作る」は、組織の中からも作れる入口。
  // 続けて「自分用を作る」を、自分用を持たない人にだけ出す。
  // select にしないのは、矢印キーで選んだだけで画面が移らないようにするため。
  // 閉じるのは、ボタン、外を押す、Tab で外へ出る、リンクを押す、Esc。メニューの中にフォーカスがあるときに閉じたら、ボタンへ戻す
  let orgMenuOpen = false;
  let navCollapsed = (() => { try { return localStorage.getItem("sg-nav-collapsed") === "true"; } catch (e) { return false; } })();
  // 左のメニューの幅（#1513）。本番の src/lib/nav-width.ts と同じキー、範囲、読み方（数字だけの値を 200〜480 に収め、ほかは既定の 240）
  const NAV_WIDTH = { key: "sg-nav-width", fallback: 240, min: 200, max: 480, step: 16 };
  const navWidthLimit = () => Math.max(NAV_WIDTH.min, Math.min(NAV_WIDTH.max, Math.floor(window.innerWidth * 0.4)));
  const clampNavWidth = (w, limit = NAV_WIDTH.max) => Math.min(limit, Math.max(NAV_WIDTH.min, Math.round(w)));
  let navWidth = (() => { try { const v = localStorage.getItem(NAV_WIDTH.key); return v !== null && /^\d{1,4}$/.test(v) ? clampNavWidth(Number(v)) : NAV_WIDTH.fallback; } catch (e) { return NAV_WIDTH.fallback; } })();
  // カタログの見本は、開いた状態と閉じた状態、組織の数、招待の有無を替えて並べるので、引数で渡す。live が偽なら押しても動かない
  // moving は別の組織へ移っている最中（本番の OrganizationSwitcher の moving）。名前の欄に「移っています」を出す
  // 自分用の組織（kind が personal）は、名前の代わりに辞書の「自分用」で出す。
  // 「自分用を作る」は、入れる組織（orgs）にも停止した組織（suspended）にも自分用が無い人にだけ出す（canCreatePersonal）。
  const orgName = (k) => (k.kind === "personal" ? t("personalOrganizationName") : k.name);
  function orgMenuHtml({ open = orgMenuOpen, id = "org-menu-list", live = true, orgs = D.organizations, suspended = [], invited = (D.receivedInvites || []).length > 0, moving = false, canCreatePersonal = ![...orgs, ...suspended].some((k) => k.kind === "personal") } = {}) {
    const current = orgs.find((k) => k.slug === D.organization) || orgs[0];
    const shown = moving ? t("organizationMoving") : orgName(current);
    const label = `${[t("organization"), shown, invited ? "届いた招待あり" : ""].filter(Boolean).join(" ")}。${t("organization")}を切り替える`;
    return `<div class="org-menu"><button class="org-menu-button" type="button" aria-expanded="${open}" aria-controls="${id}" aria-label="${esc(label)}" ${moving ? 'data-moving="true"' : ""} ${live ? "data-org-menu" : ""}><span class="org-menu-label">${t("organization")}</span> <b>${esc(shown)}</b>${invited ? ' <span class="chip">届いた招待あり</span>' : ""}${invited ? '<span class="org-menu-invite" aria-hidden="true"></span>' : ""}${icon("chevron")}</button><span class="visually-hidden" role="status">${moving ? t("organizationMoving") : ""}</span>
      <ul class="org-menu-list" id="${id}" aria-label="入れる${t("organization")}" ${open ? "" : "hidden"}>${orgs.map((k) => `<li><a href="today.html"${k.slug === current.slug ? ' aria-current="page"' : ""}><span class="org-menu-name">${esc(orgName(k))}</span>${k.slug === current.slug ? icon("check") : ""}</a></li>`).join("")}<li class="is-aside"><a href="organizations.html"><span class="org-menu-name">${t("organizationList")}</span>${invited ? '<span class="org-menu-note">招待が届いています</span>' : ""}</a></li><li class="is-aside"><button type="button" ${live ? 'data-dialog="createMyOrganization"' : ""}><span class="org-menu-name">${t("organization")}を作る</span></button></li>${canCreatePersonal ? `<li class="is-aside"><button type="button" ${live ? 'data-dialog="createPersonalOrganization"' : ""}><span class="org-menu-name">${t("createPersonalOrganizationAction")}</span></button></li>` : ""}</ul></div>`;
  }
  function setOrgMenu(open, focus) {
    orgMenuOpen = open;
    const slot = document.getElementById("org-menu-slot");
    if (slot) slot.innerHTML = orgMenuHtml();
    if (focus) document.querySelector("[data-org-menu]")?.focus();
  }
  // メニューの中にフォーカスがあるときに閉じるなら、ボタンへ戻す
  function closeOrgMenu() {
    setOrgMenu(false, !!document.activeElement?.closest?.(".org-menu"));
  }
  document.addEventListener("focusout", (ev) => {
    const next = ev.relatedTarget;
    if (orgMenuOpen && next && !next.closest(".org-menu")) setOrgMenu(false);
  });
  // ワークスペースの一覧（左のメニューの「ワークスペース」の見出しの下）。見出しのボタンで畳み、畳んだ状態は本番と同じキーに覚える（#1515）。
  // 行は通常のリンクで、押すとそのワークスペースのバックログへ移る。畳むのは一覧だけ
  const WS_LIST_KEY = "sg-nav-workspaces-collapsed";
  let workspaceListCollapsed = false;
  try { workspaceListCollapsed = localStorage.getItem(WS_LIST_KEY) === "true"; } catch { /* 覚えられない端末は開いた状態 */ }
  function workspaceListHtml({ collapsed = workspaceListCollapsed, id = "app-nav-workspaces", live = true, workspaces = Object.entries(D.workspaces).map(([id, w]) => ({ id, ...w })), current = { id: D.workspace, ...D.workspaces[D.workspace] }, inWorkspaceScreen = !page || !["today", "notifications", "orgwiki", "me", "admin", "favorites", "operator"].includes(page.current) } = {}) {
    const label = t("workspaceListToggleLabel").replace("{workspace}", t("workspace"));
    const listLabel = t("workspaceNavListLabel").replace("{workspace}", t("workspace"));
    const row = (w) => `<li data-name="${esc(w.name)}"><a class="nav-item" href="${firstHref("backlog.html")}${first ? "&" : "?"}workspace=${encodeURIComponent(w.id)}" title="${esc(w.name)}" ${live ? `data-ws-target="${esc(w.id)}"` : ""}${w.id === current.id && inWorkspaceScreen ? ' aria-current="page"' : ""}><span class="nav-item-label">${esc(w.name)}</span>${w.id === current.id ? icon("check") : ""}</a></li>`;
    const outside = workspaces.some((w) => w.id === current.id) ? "" : `<li><span class="nav-item is-current" aria-current="page" title="${esc(current.name)}"><span class="nav-item-label">${esc(current.name)}</span>${icon("check")}</span></li>`;
    return `<div class="nav-group is-toggle"><button class="nav-group-toggle" type="button" aria-expanded="${!collapsed}" aria-controls="${id}" aria-label="${esc(label)}" ${live ? "data-ws-list" : ""}>${icon("chevron")}<span class="nav-group-label">${t("workspace")}</span></button></div>
      <ul class="nav-ws-list" id="${id}" aria-label="${esc(listLabel)}" ${collapsed ? "hidden" : ""}>${outside}${workspaces.map(row).join("")}</ul>`;
  }
  function toggleWorkspaceList(button) {
    workspaceListCollapsed = button.getAttribute("aria-expanded") === "true";
    try { localStorage.setItem(WS_LIST_KEY, String(workspaceListCollapsed)); } catch { /* 覚えないだけにする */ }
    button.setAttribute("aria-expanded", String(!workspaceListCollapsed));
    document.getElementById(button.getAttribute("aria-controls"))?.toggleAttribute("hidden", workspaceListCollapsed);
  }
  // アカウントのメニュー。上の帯の自分の名前を押すと開き、中は「マイプロフィール」、管理者だけ「組織の管理」、最後に「ログアウト」。
  // 開閉は組織の切り替えと同じ: ボタン、外を押す、Tab で外へ出る、Esc。メニューの中にフォーカスがあるときに閉じたら、ボタンへ戻す。
  // 見本ではログアウトせず、トーストだけを出す。運用者の画面（operator.html）は紙の枠なので、このメニューを持たず紙の下のボタンでログアウトする
  let accountMenuOpen = false;
  // 今の組織で自分が管理者か。上の帯のアカウントのボタンと、スマホの見出しの丸いボタンで同じ値を使う
  function isAdminHere() {
    return !!D.organizations.find((org) => org.slug === D.organization)?.admin;
  }

  // アカウントのボタンの読み上げの名前。見えている頭文字、名前、管理者の札を、表示順に含める（WCAG 2.5.3。本番の AccountMenu.svelte と同じ）。
  // 760px 以下でアバターだけを見せるときも同じ名前にする
  function accountMenuLabel(admin = isAdminHere()) {
    const name = user(D.me).name;
    return t("accountMenuLabel").replace("{name}", [[...name][0] ?? "?", name, admin ? t("admin") : ""].filter(Boolean).join(" "));
  }

  // busy は、ログアウトを押して結果を待っている間（項目を aria-disabled にして文言を替え、読み上げの領域に伝える）。
  // admin は管理者の印を出し、読み上げの名前にも含める
  function accountMenuHtml({ invitationState = "ready", open = accountMenuOpen, id = "account-menu-list", live = true, busy = false, admin = isAdminHere(), invitationCount = (D.receivedInvites || []).length } = {}) {
    const name = user(D.me).name;
    // 名前と管理者の札は .me-detail にまとめ、760px 以下ではアバターだけにする
    const who = `${avatarOf(D.me, { image: user(D.me).avatar_url })} <span class="me-detail">${esc(name)}${admin ? ` <span class="chip">${t("admin")}</span>` : ""}</span>`;
    const label = accountMenuLabel(admin);
    const count = invitationCount;
    const pending = invitationState === "loading" || invitationState === "retrying";
    const status = invitationState === "ready" ? "" : `<li class="account-menu-status"><span role="${pending ? "status" : "alert"}">${t(pending ? "invitationCountLoading" : "invitationCountFailed")}</span>${invitationState === "loading" ? "" : `<button class="btn is-sm" type="button" ${pending ? 'aria-disabled="true"' : ""} ${live ? 'data-toast="見本のため、招待件数は読み直しません"' : ""}>${t(pending ? "retrying" : "retry")}</button>`}</li>`;
    const items = `<li><a href="${firstHref("me.html")}" ${page && page.current === "me" ? 'aria-current="page"' : ""} ${live ? "data-account-link" : ""}><span class="org-menu-name">${t("pageMe")}</span>${count > 0 ? `<span class="account-menu-badge" aria-hidden="true">${t("navInvitationsBadge").replace("{count}", count)}</span><span class="visually-hidden">${t("navInvitationsLabel").replace("{count}", count)}</span>` : ""}</a></li>${admin ? `<li><a href="${firstHref("admin.html")}" ${page && page.current === "admin" ? 'aria-current="page"' : ""} ${live ? "data-account-link" : ""}><span class="org-menu-name">${t("pageOrgAdmin")}</span></a></li>` : ""}<li><a href="billing.html" ${live ? "data-account-link" : ""}><span class="org-menu-name">${t("billingOpen")}</span></a></li>`;
    return `<div class="account-menu"><button class="account-menu-button" type="button" aria-expanded="${open}" aria-controls="${id}" aria-label="${esc(label)}" ${live ? "data-account-menu" : ""}><span class="me">${who}</span>${count > 0 ? '<span class="account-menu-invite" aria-hidden="true"></span>' : ""}${icon("chevron")}</button>
      <span class="visually-hidden" role="status">${busy ? t("logoutMoving") : ""}</span>
      <ul class="account-menu-list" id="${id}" aria-label="${esc(label)}" ${open ? "" : "hidden"}>${items}${status}<li><button type="button" ${busy ? 'aria-disabled="true"' : ""} ${live ? 'data-toast="見本のため、ログアウトしません"' : ""}><span class="org-menu-name">${busy ? t("logoutMoving") : t("logout")}</span></button></li></ul></div>`;
  }
  function setAccountMenu(open, focus) {
    accountMenuOpen = open;
    const slot = document.getElementById("account-menu-slot");
    if (slot) slot.innerHTML = accountMenuHtml();
    if (focus) document.querySelector("[data-account-menu]")?.focus();
  }
  function closeAccountMenu() {
    setAccountMenu(false, !!document.activeElement?.closest?.(".account-menu"));
  }
  document.addEventListener("focusout", (ev) => {
    const next = ev.relatedTarget;
    if (accountMenuOpen && next && !next.closest(".account-menu")) setAccountMenu(false);
  });
  const FIRST_LABEL = { member: "最初の日・一般", leader: "最初の日・リーダー", admin: "最初の日・管理者" };
  const firstLabel = (role) => FIRST_LABEL[role] || "使い込んだ状態";
  // 使い込んだ状態 → 最初の日（一般 → リーダー → 管理者）の順に回す。今の画面に見本がなければ今日やることへ
  function cycleFirst() {
    const order = [null, ...FIRST_ROLES];
    const next = order[(order.indexOf(first) + 1) % order.length];
    const here = ACCOUNT_SCREENS[page.current] ? `${page.current}.html` : (PAGES.find((p) => Array.isArray(p) && p[0] === page.current) || [])[3] || "today.html";
    const target = !next || FIRST_PAGES[next].includes(here) ? here : "today.html";
    location.href = firstHref(target, next);
  }
  let page = null;
  // 同じ検索とアカウントを見出しに移し、本文の再描画前には帯へ戻す。
  let mobileToolsNarrow = null;
  function restoreMobilePageTools() {
    mobileToolsNarrow = null;
    const bar = document.querySelector(".topbar");
    if (!bar) return;
    for (const selector of ["[data-nav-search-toggle]", "#nav-search-box", "#account-menu-slot"]) {
      const node = document.querySelector(selector);
      if (node && node.parentElement !== bar) {
        if (selector === "#account-menu-slot") bar.append(node);
        else bar.insertBefore(node, bar.querySelector(".topbar-tools"));
      }
    }
    document.querySelector(".mobile-page-tools")?.remove();
    document.querySelector(".mobile-page-head")?.remove();
  }
  function syncMobilePageTools() {
    if (!page || page.operator) return;
    const narrow = matchMedia("(max-width: 760px)").matches;
    if (narrow === mobileToolsNarrow && (!narrow || document.querySelector(".mobile-page-tools"))) return;
    restoreMobilePageTools();
    if (!narrow) { mobileToolsNarrow = false; return; }
    const content = document.getElementById("content");
    let row = content.querySelector(".page-title-row");
    if (!row) {
      row = document.createElement("header");
      row.className = "mobile-page-head page-head-row";
      row.innerHTML = `<h2 class="page-title">${esc(currentCrumbs().at(-1)?.label || "")}</h2>`;
      content.prepend(row);
    }
    const tools = document.createElement("div");
    tools.className = "mobile-page-tools";
    tools.setAttribute("role", "group"); tools.setAttribute("aria-label", t("mobilePageToolsLabel"));
    row.append(tools);
    for (const selector of ["[data-nav-search-toggle]", "#nav-search-box", "#account-menu-slot"]) {
      const node = document.querySelector(selector);
      if (node) tools.append(node);
    }
    mobileToolsNarrow = true;
  }
  window.addEventListener("resize", syncMobilePageTools);
  function redraw() {
    if (!page) return;
    if (!page.operator) {
      document.getElementById("org-menu-slot").innerHTML = orgMenuHtml();
      document.getElementById("account-menu-slot").innerHTML = accountMenuHtml();
      document.getElementById("breadcrumb-slot").innerHTML = breadcrumbHtml();
      // ワークスペースの画面だけ、パンくずの下にタブの帯を置く（組織の画面には置かない。帯が無いときはパンくずの下の余白を 8px に詰める）
      const inWs = PAGES.findIndex((p) => Array.isArray(p) && p[0] === page.current) > PAGES.indexOf("workspace") && Object.keys(D.workspaces).length > 0;
      let tabsSlot = document.getElementById("tabs-slot");
      if (inWs && !tabsSlot) {
        tabsSlot = Object.assign(document.createElement("div"), { className: "sheet-tabs", id: "tabs-slot" });
        document.getElementById("breadcrumb-slot").after(tabsSlot);
      } else if (!inWs && tabsSlot) { tabsSlot.remove(); tabsSlot = null; }
      if (tabsSlot) tabsSlot.innerHTML = workspaceTabsHtml(page.current);
      document.getElementById("app-nav").innerHTML = navHtml(page.current, PAGES);
    }
    const tabs = document.getElementById("mobile-navigation-slot");
    if (tabs) tabs.innerHTML = mobileTabsHtml(page.current);
    syncMobileMenu();
    document.querySelectorAll("[data-assist-label]").forEach((el) => (el.textContent = `${t("assistant")}に頼む`));
    const drafts = [...document.querySelectorAll("input[data-draft]")].filter((i) => i.value).map((i) => [i.id, i.value]);
    restoreMobilePageTools();
    document.getElementById("content").innerHTML = page.render();
    syncMobilePageTools();
    drafts.forEach(([id, value]) => { const el = document.getElementById(id); if (el) el.value = value; });
    applyNavCollapsed();
    applyTheme();
    renderDrawer();
    stamped.clear();
  }
  // 左のメニューの開閉を枠とボタンの属性にだけ当てる（本文は描き直さない。開いた引き出しや入力を消さないため）。
  // CSS は [data-nav-collapsed="true"] で当てるので、値を "true" にする（toggleAttribute の空の値では当たらない）
  function applyNavCollapsed() {
    const app = document.querySelector(".app");
    if (app) { if (navCollapsed) app.setAttribute("data-nav-collapsed", "true"); else app.removeAttribute("data-nav-collapsed"); }
    // 閉じている間は綴じを hidden にして、キーボードと読み上げから外す（nav は DOM に残し、開閉のボタンの aria-controls の先を保つ）
    const binding = document.querySelector(".app > .binding");
    if (binding) binding.hidden = navCollapsed;
    const toggle = document.querySelector("[data-nav-toggle]");
    if (!toggle) return;
    const label = t(navCollapsed ? "menuExpand" : "menuCollapse");
    toggle.setAttribute("aria-expanded", String(!navCollapsed));
    toggle.setAttribute("aria-label", label);
    const tip = toggle.querySelector(".nav-tip");
    if (tip) tip.textContent = label;
  }
  // 左のメニューの幅を .app の --nav-width（CSSOM）と境目の読み上げの値に当てる。persist で端末に覚える（ドラッグの間は覚えない）
  function applyNavWidth(persist = false) {
    const app = document.querySelector(".app");
    if (app) app.style.setProperty("--nav-width", `${navWidth}px`);
    const handle = document.querySelector("[data-nav-resize]");
    if (handle) {
      handle.setAttribute("aria-valuenow", String(Math.min(navWidth, navWidthLimit())));
      handle.setAttribute("aria-valuemax", String(navWidthLimit()));
    }
    if (persist) { try { localStorage.setItem(NAV_WIDTH.key, String(navWidth)); } catch (e) { /* 覚えられないだけで、今の画面では変わる */ } }
  }
  // 境目のドラッグ、ダブルクリック、矢印キー（本番の AppShell.svelte と同じ動き）
  function bindNavResize() {
    const handle = document.querySelector("[data-nav-resize]");
    if (!handle) return;
    let drag = null;
    const collapse = () => {
      navCollapsed = true;
      try { localStorage.setItem("sg-nav-collapsed", "true"); } catch (e) { /* 覚えられないだけ */ }
      applyNavCollapsed();
      document.querySelector("[data-nav-toggle]")?.focus();
    };
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      handle.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, w: Math.min(navWidth, navWidthLimit()), stored: navWidth, moved: false };
      handle.dataset.dragging = "true";
      document.querySelector(".app")?.setAttribute("data-nav-resizing", "true");
    });
    handle.addEventListener("pointermove", (event) => {
      // 3px 未満のずれは押して離しただけとみなし、幅を変えない（本番の draggedNavWidth と同じ）
      if (drag && event.pointerId === drag.id) {
        const dx = event.clientX - drag.x;
        if (Math.abs(dx) >= 3) drag.moved = true;
        if (drag.moved) { navWidth = clampNavWidth(Math.abs(dx) >= 3 ? drag.w + dx : drag.w, navWidthLimit()); applyNavWidth(); }
        return;
      }
      handle.style.setProperty("--nav-resize-tip-y", `${event.clientY - handle.getBoundingClientRect().top}px`);
    });
    const end = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      // 見える幅が掴んだときと変わらなければ（押して離しただけ、上限に張り付いたまま動かした）、覚えた幅に戻して覚え直さない（本番の releasedNavWidth と同じ）
      const changed = drag.moved && navWidth !== drag.w;
      if (!changed) navWidth = drag.stored;
      drag = null;
      delete handle.dataset.dragging;
      document.querySelector(".app")?.removeAttribute("data-nav-resizing");
      applyNavWidth(changed);
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("lostpointercapture", end);
    handle.addEventListener("pointerleave", () => handle.style.removeProperty("--nav-resize-tip-y"));
    handle.addEventListener("dblclick", collapse);
    handle.addEventListener("keydown", (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const shown = Math.min(navWidth, navWidthLimit());
      const next = { ArrowLeft: shown - NAV_WIDTH.step, ArrowRight: shown + NAV_WIDTH.step, Home: NAV_WIDTH.min, End: navWidthLimit() }[event.key];
      if (event.key === "Enter") { event.preventDefault(); collapse(); return; }
      if (next === undefined) return;
      event.preventDefault();
      // 端に張り付いて見た目が変わらないときは覚え直さない（本番の keyedNavWidth と同じ）
      const clamped = clampNavWidth(next, navWidthLimit());
      if (clamped === shown) return;
      navWidth = clamped;
      applyNavWidth(true);
    });
    window.addEventListener("resize", () => applyNavWidth());
  }
  // 本文の見出しの上のパンくず「組織 › ワークスペース › 画面」（本文の直前の帯 .sheet-crumbs に入れる）。本番の Breadcrumb.svelte と同じ並びと作り。
  // 組織とワークスペースは最初の画面へのリンク、今の画面は aria-current="page"（リンクにしない）。ワークスペースは、
  // ワークスペースの中の画面だけに出す。crumbs は [{ label, href?, current? }]。省くと今の画面から組み立てる
  function breadcrumbHtml(crumbs = currentCrumbs()) {
    const items = crumbs.map((c, i) => {
      const sep = i > 0 ? `<span class="breadcrumb-sep" aria-hidden="true">›</span>` : "";
      const item = c.current ? `<span class="breadcrumb-item" aria-current="page" title="${esc(c.label)}">${esc(c.label)}</span>`
        : c.href ? `<a class="breadcrumb-item" href="${esc(c.href)}" title="${esc(c.label)}">${esc(c.label)}</a>`
        : `<span class="breadcrumb-item" title="${esc(c.label)}">${esc(c.label)}</span>`;
      return `<li>${sep}${item}</li>`;
    }).join("");
    return `<nav class="breadcrumb" aria-label="${t("breadcrumb")}"><ol>${items}</ol></nav>`;
  }
  function currentCrumbs() {
    if (!page) return [];
    const orgs = D.organizations;
    const org = orgs.find((k) => k.slug === D.organization) || orgs[0];
    const crumbs = [{ label: orgName(org), href: firstHref("today.html") }];
    const index = PAGES.findIndex((p) => typeof p !== "string" && p[0] === page.current);
    if (index > PAGES.indexOf("workspace")) {
      crumbs.push({ label: D.workspaces[D.workspace].name, href: `${firstHref("backlog.html")}${first ? "&" : "?"}workspace=${encodeURIComponent(D.workspace)}` });
    }
    if (index >= 0) crumbs.push({ label: PAGES[index][2]().replace(/&amp;/g, "&"), current: true });
    else if (ACCOUNT_SCREENS[page.current]) crumbs.push({ label: t(ACCOUNT_SCREENS[page.current]), current: true });
    return crumbs;
  }
  // 画面の見本を組み立てる。render は中身の HTML を返す関数。
  // opts.operator なら運用者の画面の枠にする。本番の /operator と同じく、左のメニューと上の帯を置かず、
  // 幅の広い紙（.gate.is-wide）1枚に組む。render は紙の中身を返す
  // opts.gate は請求などの組織の枠の外の画面。render が返す複数の紙を .gate-stack に入れる
  // 右下のフィードバックの入口は、本番と同じく組織の枠と運用の画面にだけ置く（請求などの枠の外の画面には置かない）
  function mount(current, render, opts = {}) {
    page = { current, render, operator: !!opts.operator || !!opts.gate };
    if (page.operator) {
      document.getElementById("app").innerHTML = `
    ${opts.gate ? '<main class="gate"><div class="gate-stack" id="content"></div></main>' : '<main class="gate is-wide"><div class="gate-stack"><section class="gate-sheet" id="content"></section></div></main>'}
    ${opts.gate ? "" : `<button class="feedback-launch" type="button" data-dialog="feedback" aria-label="${t("feedbackOpen")}" title="${t("feedbackOpen")}" aria-haspopup="dialog">${icon("message")}</button>`}
    <div class="dialog" id="dialog" hidden></div>
    <div class="toasts" id="toasts" aria-live="polite"></div>`;
      applyTheme();
      redraw();
      return;
    }
    const bell = first ? `<button class="pill" type="button" aria-label="通知 0件">${icon("bell")}</button>`
      : `<button class="pill" type="button" aria-label="通知 3件">${icon("bell")}<span class="pill-count">3</span></button>`;
    document.getElementById("app").innerHTML = `
    <div class="app">
      <div class="topbar">
        <div class="topbar-start">
          <button class="nav-toggle" type="button" data-nav-toggle aria-expanded="${!navCollapsed}" aria-controls="app-nav" aria-label="${t(navCollapsed ? "menuExpand" : "menuCollapse")}">${icon("panel")}<span class="nav-tip" aria-hidden="true">${t(navCollapsed ? "menuExpand" : "menuCollapse")}</span></button>
          <a class="brand" href="index.html" title="デザインシステムのカタログへ">${brandSymbol}<span class="visually-hidden">Banmen</span></a>
        </div>
        <button class="nav-search-toggle" type="button" data-nav-search-toggle aria-label="${t("navSearchLabel")}" aria-expanded="false" aria-controls="nav-search-box" aria-keyshortcuts="Control+K Meta+K">${icon("search")}</button>
        <div class="nav-search" id="nav-search-box" role="search" aria-label="${t("navSearchLabel")}">${icon("search")}<input class="nav-search-input" id="nav-search-input" type="text" role="combobox" autocomplete="off" spellcheck="false" aria-label="${t("navSearchLabel")}" aria-expanded="false" aria-controls="nav-search-list" aria-autocomplete="list" aria-keyshortcuts="Control+K Meta+K" placeholder="${t("navSearchPlaceholder")}"><kbd class="kbd nav-search-key" aria-hidden="true">${ASSIST_KEY}</kbd><ul class="nav-search-list" id="nav-search-list" role="listbox" aria-label="${t("navSearchLabel")}" hidden></ul><span class="visually-hidden" role="status" id="nav-search-status"></span></div>
        <div class="topbar-tools">
          <button class="pill assist-launch" type="button" data-assist-open>${icon("spark")}<span data-assist-label></span></button>
          <button class="pill" type="button" data-switch="theme">${icon("moon")}<span data-theme-label></span></button>
          <button class="pill" type="button" data-switch="first">${icon("redo")}<span>見本: ${firstLabel(first)}</span></button>
          ${bell}
        </div>
        <div id="org-menu-slot"></div>
        <span id="account-menu-slot"></span>
      </div>
      <aside class="binding" aria-label="メニュー"${navCollapsed ? " hidden" : ""}><div class="binding-inner">
        <div class="binding-body">
          <nav class="nav" id="app-nav"></nav>
          <p class="binding-foot">デザインの見本。データはすべて架空の例です</p>
        </div>
      </div><div class="nav-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-label="${t("navResize")}" aria-controls="app-nav" aria-keyshortcuts="Enter" aria-valuenow="${navWidth}" aria-valuemin="${NAV_WIDTH.min}" aria-valuemax="${NAV_WIDTH.max}" data-nav-resize><span class="nav-resize-tip" aria-hidden="true">${t("navResizeTip")}</span></div></aside>
      <div class="sheet">
        <div class="sheet-head"><div class="sheet-crumbs" id="breadcrumb-slot"></div></div>
        <main class="content" id="content"></main>
      </div>
    </div>
    <div id="mobile-navigation-slot"></div>
    <dialog class="mobile-menu" id="mobile-menu" aria-label="${t("mobileMenu")}"><div class="mobile-menu-sheet"><div class="mobile-menu-head"><h2>${t("menu")}</h2><button class="icon-btn" type="button" data-mobile-menu-close aria-label="${t("close")}">${icon("x")}</button></div><div class="mobile-menu-foot"><button class="nav-item" type="button" data-dialog="feedback" aria-haspopup="dialog">${icon("message")}<span class="nav-item-label">${t("feedbackOpen")}</span></button></div></div></dialog>
    <div class="scrim" id="scrim" data-close-drawer hidden></div>
    <aside class="drawer" id="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" hidden></aside>
    <button class="feedback-launch" type="button" data-dialog="feedback" aria-label="${t("feedbackOpen")}" title="${t("feedbackOpen")}" aria-haspopup="dialog">${icon("message")}</button>
    <div class="dialog" id="dialog" hidden></div>
    <div class="toasts" id="toasts" aria-live="polite"></div>`;
    document.querySelector("[data-switch='theme']").addEventListener("click", cycleTheme);
    // 押し続けた Enter の繰り返しでは押さない（Space は keyup で押されるので繰り返しでは押されない。境目の Enter で閉じた後、繰り返しがこのボタンに届いて開き直さないため。本番の AppShell と同じ）
    document.querySelector("[data-nav-toggle]").addEventListener("keydown", (event) => {
      if (event.repeat && event.key === "Enter") event.preventDefault();
    });
    document.querySelector("[data-nav-toggle]").addEventListener("click", () => {
      navCollapsed = !navCollapsed;
      try { localStorage.setItem("sg-nav-collapsed", String(navCollapsed)); } catch (e) { /* 覚えられないだけで、今の画面では開閉する */ }
      applyNavCollapsed();
    });
    document.querySelector("[data-switch='first']")?.addEventListener("click", cycleFirst);
    bindNavResize();
    applyNavWidth();
    const mobileMenu = document.getElementById("mobile-menu");
    let pressedOutside = false;
    let releasedOutside = false;
    mobileMenu.addEventListener("cancel", (event) => { event.preventDefault(); closeMobileMenu(); });
    mobileMenu.addEventListener("pointerdown", (event) => { pressedOutside = event.target === mobileMenu; });
    mobileMenu.addEventListener("pointerup", (event) => { releasedOutside = event.target === mobileMenu; });
    mobileMenu.addEventListener("click", (event) => {
      if (event.target === mobileMenu && pressedOutside && releasedOutside) closeMobileMenu();
      pressedOutside = false; releasedOutside = false;
    });
    applyTheme();
    redraw();
    const storyId = new URLSearchParams(location.search).get("story");
    const openStory = !new URLSearchParams(location.search).get("task") && storyId && Object.hasOwn(D.stories, storyId) && !location.pathname.endsWith("/task.html");
    if (openStory) openDrawer(storyId, null, false, null, "story");
    const epicId = new URLSearchParams(location.search).get("epic_id");
    if (!openStory && !new URLSearchParams(location.search).get("task") && epicId && Object.hasOwn(D.epics, epicId)) openDrawer(epicId, null, false, null, "epic");
    const taskId = openStory ? null : new URLSearchParams(location.search).get("task");
    if (taskId) {
      if (location.pathname.endsWith("/task.html")) {
        drawer.mode = "page";
        document.getElementById("content").append(document.getElementById("drawer"));
      }
      openDrawer(taskId, null);
    }
  }

  // 招待と管理者の指名で人を指す欄。手段を選ぶと、欄の名前、例、説明だけを差し替える（描き直さない）。
  // hints は手段ごとの説明。Google はメールアドレスで指し、本人のログインで sub に結ぶ（data-model.md）
  const LOGIN_VIA = {
    github: { name: "GitHub", label: "GitHub のユーザー名", example: "例: kotone-dev" },
    google: { name: "Google", label: "Google のメールアドレス", example: "例: mio.hoshino@example.com" },
    password: { name: "メールアドレスとパスワード", label: "メールアドレス", example: "例: mio.hoshino@example.com" },
  };
  // action は欄の右に並べるボタン（確かめるなど）。入力欄とボタンだけを .input-row に並べ、ヒントはその下に出す
  function loginTarget(id, { title = "ログインの手段", hints = {}, disabled = false, action = "" } = {}) {
    const vias = ["github", "google"];
    if (hints.password) vias.push("password");
    const radios = vias.map((k, i) => `<label><input type="radio" name="${id}-via" value="${k}" data-login-via="${id}" ${i === 0 ? "checked" : ""} ${disabled ? "disabled" : ""}><span>${LOGIN_VIA[k].name}</span></label>`).join("");
    const hintHtml = vias.filter((k) => hints[k]).map((k) => `<span class="field-hint" data-login-hint="${k}" ${k === vias[0] ? "" : "hidden"}>${hints[k]}</span>`).join("");
    return `<div class="field"><span class="field-label">${title}</span><div class="segmented" role="radiogroup" aria-label="${title}">${radios}</div></div>
      <div class="field"><label class="field-label" for="${id}" data-login-label>${LOGIN_VIA[vias[0]].label}</label>${(() => {
        const input = `<input class="input mono" id="${id}" placeholder="${LOGIN_VIA[vias[0]].example}" ${disabled ? "disabled" : ""}>`;
        return action ? `<div class="input-row">${input}${action}</div>` : input;
      })()}${hintHtml}</div>`;
  }
  // 運用者が管理者を指名するときの、手段ごとの説明
  const adminHints = () => ({
    github: `GitHub のユーザー ID に解決します。その人が GitHub でログインすると、この${t("organization")}の${t("admin")}として入れます。`,
    google: `その人が招待の URL を開き、このメールアドレスの Google アカウントでログインすると、${t("admin")}として入れます。招待の URL は14日で切れます。`,
    password: `本人が指名の URL を開き、パスワードの設定または確認をすると、${t("admin")}として入れます。指名の URL は14日で切れます。`,
  });
  // 運用者が管理者を指名し直すときの、手段ごとの説明（GitHub は確かめてから指名する）
  const reassignHints = () => ({
    github: "GitHub のユーザー ID に解決します。「確かめる」を押して、指名する人を見て確かめてから指名します。",
    google: adminHints().google,
    password: adminHints().password,
  });
  // 招待と指名を決めたあと。Google なら、このときだけ出る招待の URL をダイアログで見せる。
  // reissue を付けると、URL を失ったときと期限が切れたときの直し方（指名し直し）を添える（運用者の指名）。
  // 見本の URL は固定の架空の値
  // workspace を付けると、ワークスペースへの招待（メンバーの画面）の文にする（本番の MemberInvite.svelte と辞書の inviteUrl* と同じ文）
  function inviteLink(id, done, reissue = false, workspace = false) {
    const via = document.querySelector(`[data-login-via="${id}"]:checked`)?.value;
    if (via !== "google" && via !== "password") { closeDialog(); toast(`${icon("check")}${esc(done)}`); return; }
    const password = via === "password";
    const urlLabel = password ? "指名の URL" : "招待の URL";
    const path = password ? "/invite/password" : "/invite";
    const lead = password
      ? `${esc(done)}。Banmen はメールを送りません。本人に次の指名の URL を伝えてください。`
      : workspace
      ? `招待しました。Banmen はメールを送りません。この招待の URL を本人に伝えてください。本人がこの URL を開き、招待したメールアドレスの Google アカウントでログインすると、招待を承諾して${t("workspace")}に入れます。`
      : `${esc(done)}。この URL を本人に伝えてください。本人がこの URL を開き、招待したメールアドレスの Google アカウントでログインすると入れます。`;
    openDialog(urlLabel,
      `<p>${lead}</p>
       <div class="field"><label class="field-label" for="d-iu">${urlLabel}</label>
         <div class="input-row"><input class="input mono" id="d-iu" value="https://banmen.ucan-lab.workers.dev${path}#Qm7tX2vLr9aKpE4wZc8hN3bYd6fGs1uJ0oTiRl5eWxA" readonly>
           <button class="btn" type="button" data-toast="${urlLabel} をコピーしました">${icon("link")}コピー</button></div></div>
       <div class="callout is-info">${icon("check")}<span>${password ? "指名したメールアドレス" : "次のメールアドレスの Google アカウントでログインするよう伝えてください。"} <b class="mono wrap-anywhere">mio.hoshino@example.com</b></span></div>
       <div class="callout is-warn">${icon("alert")}<span>この URL はこの画面を閉じると二度と出せません。期限は14日（2026/11/09 09:00 まで）です。期限までに本人へ伝えてください。</span></div>
       ${reissue ? `<p class="field-hint">URL を失ったときや期限が切れたときは、一覧の「${t("admin")}を指名」から指名し直すと、新しい${urlLabel}が出ます。</p>` : ""}
       ${workspace ? `<p class="field-hint">URL を失ったときや期限が切れたときは、同じメールアドレスで招待し直すと、新しい招待の URL が出ます（期限が切れた後は、${t("organization")}の人数が上限なら招待し直せません）。招待し直すと（ほかの${t("leader")}が招待し直したときも）、前の招待の URL は使えなくなります。</p>` : ""}`,
      `<button class="btn is-primary" type="button" data-close-dialog>閉じる</button>`);
  }
  document.addEventListener("change", (ev) => {
    const el = ev.target.closest("[data-login-via]");
    if (!el) return;
    const via = LOGIN_VIA[el.value];
    const input = document.getElementById(el.dataset.loginVia);
    const field = input.closest(".field");
    field.querySelector("[data-login-label]").textContent = via.label;
    input.placeholder = via.example;
    field.querySelectorAll("[data-login-hint]").forEach((h) => (h.hidden = h.dataset.loginHint !== el.value));
    // 組織の作成のダイアログ: GitHub は確かめるまで作れない。Google はメールアドレスで指し、確かめる手順が無く、すぐ作れる
    // 管理者の指名し直しのダイアログも同じ（確かめるボタン d-rz、確かめた人 d-rv、指名する d-rb）
    const ids = { "d-ka": ["d-kz", "d-kv", "d-kb"], "d-ra": ["d-rz", "d-rv", "d-rb"] }[el.dataset.loginVia];
    if (ids && document.getElementById(ids[2])) {
      const needsLookup = el.value === "github";
      document.getElementById(ids[0]).hidden = !needsLookup;
      document.getElementById(ids[1]).hidden = true;
      document.getElementById(ids[2]).disabled = needsLookup;
    }
  });

  // 上限の変更のダイアログ: 「ほかの値」を選んでいる間だけ、人数と容量の欄（d-qo）を出す（本番の OrganizationQuotaDialog と同じ）。
  // 見本の今の上限（15 人・30 GB）と同じ値を選んでいる間は「変える」を aria-disabled にし、理由（d-qu）を添える。押せるときだけ閉じてトーストを出す
  const syncQuotaDialog = () => {
    const chosen = document.querySelector("[data-quota-choice]:checked");
    const submit = document.getElementById("d-qs");
    if (!chosen || !submit) return;
    document.getElementById("d-qo").hidden = chosen.value !== "other";
    const same = chosen.value === "small_organization" ||
      (chosen.value === "other" && document.getElementById("d-qm").value === "15" && document.getElementById("d-qg").value === "30");
    submit.setAttribute("aria-disabled", String(same));
    document.getElementById("d-qu").hidden = !same;
    if (same) {
      submit.removeAttribute("data-close-dialog");
      submit.removeAttribute("data-toast");
    } else {
      submit.setAttribute("data-close-dialog", "");
      submit.setAttribute("data-toast", "「あおば開発」の上限を変えました");
    }
  };
  document.addEventListener("change", (ev) => { if (ev.target.closest("[data-quota-choice]")) syncQuotaDialog(); });

  // 契約の変更のダイアログ: 契約と上限の両方が今の値と同じなら「変える」を無効にする。旧ビジネスの50人枠を揃えるときは上限の低下を知らせる
  const planLimits = { small: [3, 10], team: [15, 30], business: [30, 100], pro: [50, 100] };
  const syncPlanDialog = () => {
    const plan = document.querySelector('input[name="d-p"]:checked');
    const interval = document.querySelector('input[name="d-pi"]:checked');
    const submit = document.getElementById("d-plan-submit");
    if (!plan || !interval || !submit) return;
    const custom = plan.value === "custom";
    document.getElementById("d-p-custom").hidden = !custom;
    const [members, size] = custom
      ? [Number(document.getElementById("d-p-members").value), Number(document.getElementById("d-p-size").value)]
      : planLimits[plan.value];
    const valid = Number.isInteger(members) && members >= 1 && members <= 10000 && Number.isInteger(size) && size >= 1 && size <= 102400;
    const samePlan = plan.value === submit.dataset.planCurrent;
    const used = Number(submit.dataset.planUsed);
    const same = samePlan && interval.value === "monthly" && members === 50 && size === 100;
    document.getElementById("d-p-current-lower").hidden = !valid || !samePlan || (members >= 50 && size >= 100);
    submit.setAttribute("aria-disabled", String(same));
    document.getElementById("d-p-invalid").hidden = valid;
    document.getElementById("d-pu").hidden = !same;
    const after = document.getElementById("d-pa");
    after.hidden = same || !valid;
    after.textContent = `変えた後の上限は ${members} 人・${size} GB です。`;
    document.getElementById("d-po").hidden = !valid || members >= used;
    document.querySelector("#d-po span").textContent = `今の人数（${used} 人）が、変えた後の上限（${members} 人）を超えます。今いる人はそのまま残り、上限を下回るまで新しい人の招待と管理者への指名だけを止めます。`;
    document.getElementById("d-pq").hidden = !valid || size >= 42;
    submit.removeAttribute("data-close-dialog");
    submit.removeAttribute("data-toast");
    if (same) submit.setAttribute("aria-describedby", "d-pu");
    else submit.removeAttribute("aria-describedby");
  };
  document.addEventListener("change", (ev) => { if (ev.target.closest("[data-plan-choice]")) syncPlanDialog(); });
  document.addEventListener("input", (ev) => { if (ev.target.closest("#d-qm, #d-qg")) syncQuotaDialog(); if (ev.target.closest("#d-p-members, #d-p-size")) {
    const input = ev.target;
    input.setAttribute("aria-invalid", "false");
    input.setAttribute("aria-describedby", `${input.id}-hint`);
    input.closest(".field").classList.remove("is-invalid");
    document.getElementById(`${input.id}-error`).hidden = true;
    syncPlanDialog();
  } });
  function syncStorageDialog() {
    const first = document.getElementById("d-storage10"), second = document.getElementById("d-storage50");
    if (!first || !second) return;
    const valid = [first, second].every((input) => input.value !== "" && input.validity.valid);
    const interval = document.querySelector('input[name="d-storage-interval"]:checked')?.value || first.dataset.interval;
    const same = first.dataset.contracted === "true" && Number(first.value) === Number(first.dataset.initial10) && Number(second.value) === Number(first.dataset.initial50) && interval === first.dataset.interval;
    const submit = document.getElementById("d-storage-submit");
    submit.setAttribute("aria-disabled", String(!valid || same));
    const next = Number(first.dataset.base) + Number(first.value) * 10 + Number(second.value) * 50;
    document.getElementById("d-storage-after").textContent = valid ? `変えた後の添付ファイルと Wiki の上限は ${next} GB です。${same ? "今と同じ口数と支払いの周期です。" : ""}` : "それぞれ 0〜100 の整数で入力してください。";
    document.getElementById("d-storage-over").hidden = !valid || next >= Number(first.dataset.used);
    const lower = document.getElementById("d-storage-lower");
    lower.hidden = !valid || first.dataset.personal !== "true" || first.dataset.contracted === "true" || next >= Number(first.dataset.current);
    lower.querySelector("span").textContent = `現在の上限 ${first.dataset.current} GB は、パーソナルの標準容量と追加口数から決まる ${next} GB に下がります。既存のファイルは残ります。`;
    if (valid && !same) {
      submit.setAttribute("data-close-dialog", "");
      submit.setAttribute("data-toast", "追加容量を変えました");
    } else {
      submit.removeAttribute("data-close-dialog");
      submit.removeAttribute("data-toast");
    }
  }
  document.addEventListener("input", (ev) => { if (ev.target.closest("[data-storage-choice]")) syncStorageDialog(); });


  // ストーリーの親名の操作も、カードの見本の範囲だけで働く。本番の SprintCard とスプリントの画面の trackStoryHover に合わせる。
  // ポインタはカードのどこに乗っても、そのカードのストーリーを強調する（親のないカードは消す）。カードの隙間（列と盤の地）では直前の強調を保ち、
  // 見出しや足す行に移るか盤を出たら外す。ポインタがある間はフォーカスより先で、外れたら親名のボタンのフォーカスの強調に戻す。親名へフォーカスが移ったときはフォーカスを先にする。タッチでは強調しない。
  const storyHover = new WeakMap();
  const storyFocus = new WeakMap();
  function paintStoryExample(scope) {
    const hover = storyHover.get(scope);
    const cards = [...scope.querySelectorAll(".card")];
    // 保った強調のストーリーが盤から消えていれば、フォーカスの強調に戻す
    const hovering = hover === null || (hover !== undefined && cards.some((card) => card.dataset.storyId === hover));
    // 消えたストーリーの強調は捨て、同じストーリーが戻っても出し直さない
    if (hover !== undefined && !hovering) storyHover.delete(scope);
    const storyId = hovering ? hover : (storyFocus.get(scope) ?? null);
    cards.forEach((card) => {
      card.classList.toggle("is-story-highlighted", storyId !== null && card.dataset.storyId === storyId);
      card.classList.toggle("is-story-dimmed", storyId !== null && card.dataset.storyId !== storyId);
    });
  }
  document.addEventListener("pointerover", (event) => {
    const scope = event.target.closest?.(".story-board");
    if (!scope) return;
    const card = event.target.closest(".card");
    // タッチでは強調を付けず、カードに触れたら保っていた強調も外す
    if (card && event.pointerType !== "touch") storyHover.set(scope, card.dataset.storyId || null);
    else if (event.target.matches(".board, .board-col")) return;
    else storyHover.delete(scope);
    paintStoryExample(scope);
  });
  document.addEventListener("pointerout", (event) => {
    const board = event.target.closest?.(".story-board .board");
    if (!board || (event.relatedTarget && board.contains(event.relatedTarget))) return;
    const scope = board.closest(".story-board");
    storyHover.delete(scope);
    paintStoryExample(scope);
  });
  function focusStoryExample(event, active) {
    const trigger = event.target.closest?.("[data-story-filter]");
    const scope = trigger?.closest(".story-board");
    if (!scope) return;
    // キーボードで親名へ移ったら、保ったポインタの強調を捨ててフォーカスを先にする
    if (active) {
      storyFocus.set(scope, trigger.dataset.storyFilter);
      storyHover.delete(scope);
    } else storyFocus.delete(scope);
    paintStoryExample(scope);
  }
  document.addEventListener("focusin", (event) => focusStoryExample(event, true));
  document.addEventListener("focusout", (event) => focusStoryExample(event, false));
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest?.("[data-story-filter], [data-story-clear]");
    // 「すべてクリア」は帯（.board-toolbar）の中にあるので、帯の次の .story-board を描き直す
    const root = trigger?.closest(".story-board") ?? trigger?.closest(".board-toolbar")?.nextElementSibling;
    if (!root) return;
    // 道具の帯（.board-toolbar）が前にあれば、帯も同じ絞り込みで描き直す。右端のスプリントのボタンはそのまま残す
    const toolbar = root.previousElementSibling?.classList.contains("board-toolbar") ? root.previousElementSibling : null;
    const view = {
      group: toolbar?.querySelector("[data-board-group]")?.value,
      story: trigger.dataset.storyFilter,
      q: trigger.matches("[data-story-clear]") ? "" : root.dataset.boardQ,
      assignees: trigger.matches("[data-story-clear]") ? [] : root.dataset.boardAssignees.split(",").filter(Boolean),
    };
    if (toolbar) toolbar.outerHTML = boardToolbar(root.dataset.boardSprint, { ...view, end: toolbar.querySelector(".toolbar-end").innerHTML });
    root.outerHTML = board(root.dataset.boardSprint, { ...view, key: root.dataset.boardKey, draft: root.dataset.boardDraft === "true", lead: root.dataset.boardLead === "true" });
  });

  // 担当のアバターの絞り込み（本番の BoardFilterBar）。見本は押した見た目（aria-pressed）だけを替え、カードは絞らない
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-avatar-filter]");
    if (button) button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
  });

  // ---- 担当の窓の絞り込みと、カードの題の書き換え（本番の AttrChip の searchable と SprintCard） ----
  document.addEventListener("input", (ev) => {
    const field = ev.target.closest && ev.target.closest("[data-chip-search]");
    if (!field) return;
    const panel = field.closest(".attr-search"), needle = field.value.trim().toLowerCase();
    let shown = 0, pending = false;
    panel.querySelectorAll("li").forEach((li) => {
      const action = li.hasAttribute("data-chip-action");
      // 読み込み中と「もう一度試す」の行（値を持たない）は、打った文字にかかわらず出す（本番の busy と retry の行と同じ）
      if (!action && !li.querySelector("[data-chip-value]")) {
        li.hidden = false;
        pending = true;
        return;
      }
      // 候補は選択肢の文字（data-chip-text）で絞る。行のアバターの頭文字や「?」に当てない（本番の filterAttrOptions と同じ）
      const text = li.querySelector("[data-chip-text]")?.dataset.chipText ?? li.textContent;
      li.hidden = action ? needle !== "" : !text.toLowerCase().includes(needle);
      if (!action && !li.hidden) shown++;
    });
    panel.querySelector("[data-chip-search-empty]").hidden = shown > 0 || pending;
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && ev.target.matches && ev.target.matches("[data-chip-search]")) {
      // 空の欄の Enter では選ばない。当たった候補に人がいれば担当なしより先に選び、「もう一度試す」は選ばない（本番の attrEnterChoice と同じ）
      ev.preventDefault();
      if (ev.target.value.trim()) {
        const values = visibleItems(ev.target.closest(".attr-search")).filter((b) => b.hasAttribute("data-chip-value"));
        (values.find((b) => b.dataset.chipValue !== "") ?? values[0])?.click();
      }
      return;
    }
    const input = ev.target.closest && ev.target.closest("[data-card-title-input]");
    if (!input) return;
    // 欄の中のキーは、カードの移動（Alt と矢印）に渡さない
    ev.stopPropagation();
    if (ev.isComposing || (ev.key !== "Enter" && ev.key !== "Escape")) return;
    ev.preventDefault();
    const x = task(input.dataset.cardTitleInput), next = input.value.trim();
    if (ev.key === "Enter" && next && next !== x.title) { x.title = next; toast(`${icon("check")}保存しました`); }
    redrawAll(); document.querySelector(`[data-card-edit="${x.id}"]`)?.focus();
  }, true);
  document.addEventListener("click", (ev) => {
    const button = ev.target.closest && ev.target.closest("[data-card-edit]");
    if (!button || button.getAttribute("aria-disabled") === "true") return;
    const x = task(button.dataset.cardEdit);
    if (!x) return;
    button.parentElement.querySelector(".card-title").hidden = true;
    button.insertAdjacentHTML("beforebegin", `<input class="input" type="text" autocomplete="off" aria-label="${t("fieldTitle")}" data-card-title-input="${x.id}" value="${esc(x.title)}">`);
    const input = button.parentElement.querySelector("[data-card-title-input]");
    button.remove(); input.focus(); input.select();
  });

  // 列の名前の書き換え（本番の BoardColumnHead）。名前のボタンか「⋯」の「名前を変更」で入力欄に替え、Enter で保存、Esc で戻す
  document.addEventListener("click", (ev) => {
    const hitButton = ev.target.closest && ev.target.closest("[data-column-rename], [data-column-rename-menu]");
    if (!hitButton) return;
    const head = hitButton.closest(".board-col-head");
    const button = head?.querySelector("[data-column-rename]");
    if (!button) return;
    const name = button.textContent;
    button.insertAdjacentHTML("beforebegin", `<input class="input board-col-name-input" type="text" autocomplete="off" aria-label="${t("column")}の名前" data-column-name-input value="${esc(name)}">`);
    const input = head.querySelector("[data-column-name-input]");
    button.hidden = true; input.focus(); input.select();
  });
  document.addEventListener("keydown", (ev) => {
    const input = ev.target.closest && ev.target.closest("[data-column-name-input]");
    if (!input || ev.isComposing || !["Enter", "Escape"].includes(ev.key)) return;
    ev.preventDefault();
    const button = input.parentElement.querySelector("[data-column-rename]");
    const next = input.value.trim();
    if (ev.key === "Enter" && next) {
      const taken = D.columns.some((c) => !c.done && c.name === next && c.name !== button.textContent);
      if (taken) { toast(`${icon("alert")}同じ名前の${t("column")}があります`); return; }
      button.textContent = next;
    }
    input.remove(); button.hidden = false; button.focus();
  }, true);

  // ---- 操作（見本の中だけで動き、保存はしない） ----
  document.addEventListener("change", (ev) => {
    const el = ev.target.closest("[data-repo-for]");
    if (!el) return;
    const id = el.dataset.repoFor;
    const x = task(id) || (D.inbox || []).find((y) => y.id === id);
    x.repo = el.value || null;
    redrawAll();
  });
  document.addEventListener("click", (ev) => {
    const hit = (attr) => ev.target.closest(`[${attr}]`);
    let el;
    // 行の「⋯」とチップの一覧。開閉は属性だけで、外を押すか項目を選ぶと閉じる（項目を選んだときは元のボタンにフォーカスを戻す）
    if ((el = hit("data-chip-retry"))) {
      const menu = el.closest('[role="menu"]');
      menu.innerHTML = menu.dataset.readyItems;
      menu.setAttribute("aria-busy", "false");
      placeRowMenu(menu.parentElement.querySelector("[data-row-menu]"), menu);
      menu.querySelector('[aria-checked="true"]')?.focus(); return;
    }
    const rowToggle = hit("data-row-menu");
    closeRowMenus(rowToggle, ev.target);
    if (rowToggle) { toggleRowMenu(rowToggle); return; }
    if ((el = hit("data-chip-set"))) {
      const [id, name, value] = el.dataset.chipSet.split(":");
      if (id.startsWith("preview")) {
        const root = el.closest(".row-menu"), button = root.querySelector("[data-chip-for]");
        const attr = name === "pts" ? t("points") : t("assignee");
        const text = value === "" ? attr : el.querySelector("span").textContent;
        button.querySelector(".chip-text").textContent = text;
        button.setAttribute("aria-label", `${attr}: ${value === "" ? "未設定" : text}`);
        button.title = text;
        button.classList.toggle("is-unset", value === "");
        root.querySelector(".avatar")?.remove();
        if (name === "who" && value) button.insertAdjacentHTML("beforebegin", avatarOf(value));
        root.querySelectorAll('[role="menuitemradio"]').forEach((item) => {
          item.setAttribute("aria-checked", String(item === el));
          item.querySelector(".ico")?.remove();
          if (item === el) item.insertAdjacentHTML("afterbegin", icon("check"));
        });
        closeAllRowMenus(); button.focus(); return;
      }
      // 列の末尾の空の行のチップは、作る前の選択として列ごとに持つだけで、保存しない（#1501）
      if (id.startsWith("draft-col-")) {
        const key = id.slice("draft-col-".length);
        draftChoices[key] = { ...draftChoices[key], [name]: value || null };
        redrawAll(); document.querySelector(`[data-chip-for="${id}:${name}"]`)?.focus(); return;
      }
      const x = task(id);
      if (x) { if (name === "pts") x.pts = value === "" ? null : Number(value); else if (["who", "due", "repo", "cat"].includes(name)) x[name] = value || null; }
      redrawAll(); document.querySelector(`[data-chip-for="${id}:${name}"]`)?.focus(); toast(`${icon("check")}保存しました`); return;
    }
    // 組織の切り替えを開閉する。外を押したら閉じる（押したものの動きは続ける）
    if (hit("data-org-menu")) {
      setOrgMenu(!orgMenuOpen, true);
      return;
    }
    if (orgMenuOpen && ev.target.closest(".org-menu-list a, .org-menu-list button")) closeOrgMenu();
    else if (orgMenuOpen && !ev.target.closest(".org-menu")) closeOrgMenu();
    if ((el = hit("data-ws-list"))) { toggleWorkspaceList(el); return; }
    if ((el = hit("data-ws-target"))) D.workspace = el.dataset.wsTarget;
    // アカウントのメニューも同じ。ただしログアウトの項目を押しても閉じない（本番は待ちの表示を見せるため）
    if (hit("data-account-link")) { closeAccountMenu(); return; }
    if (hit("data-account-menu")) { setAccountMenu(!accountMenuOpen, true); return; }
    if (accountMenuOpen && !ev.target.closest(".account-menu")) closeAccountMenu();
    if ((el = hit("data-favorite-retry"))) {
      if (el.getAttribute("aria-disabled") === "true") return;
      const root = el.closest("[data-favorite-retry-demo]");
      const status = root.querySelector('[role="status"]');
      const star = root.querySelector("[data-favorite-demo]");
      el.setAttribute("aria-disabled", "true");
      if (root.dataset.available !== "true") star.setAttribute("aria-busy", "true");
      status.textContent = t("retrying");
      setTimeout(() => {
        star.setAttribute("aria-busy", "false");
        el.setAttribute("aria-disabled", "false");
        if (!root.dataset.failedAgain) {
          root.dataset.failedAgain = "true";
          status.textContent = t("retryFailed");
        } else {
          root.querySelector(".field-error").hidden = true;
          star.setAttribute("aria-disabled", "false");
          if (document.activeElement === el) star.focus();
          el.hidden = true;
          status.textContent = "";
        }
      }, 700);
      return;
    }
    if ((el = hit("data-favorite-demo"))) {
      if (el.getAttribute("aria-disabled") === "true") return;
      const marked = el.getAttribute("aria-pressed") !== "true";
      el.setAttribute("aria-pressed", String(marked));
      el.title = t(marked ? "favoriteRemove" : "favoriteAdd");
      return;
    }
    if ((el = hit("data-sun"))) {
      const x = task(el.dataset.sun);
      x.todayOn = x.todayOn === D.today ? null : D.today;
      redrawAll(); document.querySelector(`[data-menu-for="${x.id}"]`)?.focus(); return;
    }
    if ((el = hit("data-done"))) {
      const x = task(el.dataset.done);
      x.doneAt = "10/20 10:12"; if (x.sprint && x.col) x.prevCol = x.col, x.col = "done";
      stamped.add(x.id); redrawAll();
      if (page?.current === "today") flashRow(document.querySelector(`[aria-labelledby="s-done"] [data-task="${x.id}"]`)?.closest(".entry"));
      toast(`${icon("check")}<span>${t("task")}を${t("done")}にしました</span>`);
      document.querySelector(`#content [data-undo="${x.id}"]`)?.focus();
      return;
    }
    if ((el = hit("data-menu-reason"))) {
      toast(`${icon("alert")}<span>${esc(el.dataset.menuReason)}</span>`); return;
    }
    if ((el = hit("data-card-column-set"))) {
      const x = task(el.dataset.cardColumnSet);
      const to = document.getElementById("d-card-column")?.value;
      const target = D.columns.find((c) => c.id === to);
      closeDialog();
      if (!target) return;
      if (target.done) { x.doneAt = "10/20 10:12"; x.prevCol = x.col; x.col = "done"; stamped.add(x.id); }
      else x.col = target.id;
      // 本番は位置を読み上げるだけで、見えるトーストは出さない（畳んだ列へ送ったときだけ出す）
      redrawAll();
      return;
    }
    if ((el = hit("data-card-parent-set"))) {
      const x = task(el.dataset.cardParentSet);
      const to = document.getElementById("d-card-parent")?.value;
      closeDialog();
      x.story = to || null;
      redrawAll();
      return;
    }
    if ((el = hit("data-card-reopen"))) {
      const x = task(el.dataset.cardReopen);
      if (x.story && D.stories[x.story]?.doneAt) { toast(`${t("done")}した${t("issue")}の下の${t("task")}は戻せません。先に${t("issue")}の${t("done")}を取り消してください。一覧を読み直します`); redrawAll(); return; }
      x.doneAt = null; x.col = x.prevCol || "c3";
      redrawAll(); document.querySelector(`#content [data-task="${x.id}"]`)?.closest(".card")?.focus(); return;
    }
    if ((el = hit("data-undo"))) {
      const x = task(el.dataset.undo);
      x.doneAt = null; if (x.col === "done") x.col = x.prevCol || "c3";
      redrawAll(); return;
    }
    if ((el = hit("data-tab"))) { setDrawerTab(el.dataset.tab); return; }
    // コメントの「編集」「取り消し」「保存」「削除」と、新しいコメントの「送る」（見本の中だけで書き換える）
    if ((el = hit("data-comment-edit"))) {
      drawer.commentEditing = Number(el.dataset.commentEdit); delete drawer.drafts.commentEdit; renderDrawer();
      document.querySelector("#drawer [data-comment-input]")?.focus(); return;
    }
    if ((el = hit("data-comment-cancel")) || (el = hit("data-comment-save"))) {
      const i = Number(el.dataset.commentCancel ?? el.dataset.commentSave);
      const c = (D.comments[drawer.id] || [])[i];
      if (el.dataset.commentSave !== undefined && c) {
        const value = document.querySelector("#drawer [data-comment-input]")?.value.trim();
        if (!value) return;
        if (value !== c.body) { c.body = value; c.edited = true; toast(`${icon("check")}コメントを直しました`); }
      }
      drawer.commentEditing = null; drawer.commentBlocked = null; delete drawer.drafts.commentEdit; renderDrawer();
      document.querySelector(`#drawer [data-comment-edit="${i}"]`)?.focus(); return;
    }
    // コメントはすぐ消し、知らせの「取り消す」で戻せる（確認のダイアログは出さない）
    if ((el = hit("data-comment-delete"))) {
      const id = drawer.id, c = (D.comments[id] || [])[Number(el.dataset.commentDelete)];
      if (!c) return;
      const before = { ...c };
      c.deleted = true; c.deletedBy = D.me; delete c.body; renderDrawer();
      toast(`${icon("check")}コメントを削除しました`, "取り消す", () => {
        for (const k of Object.keys(c)) delete c[k];
        Object.assign(c, before);
        if (drawer.id === id) renderDrawer();
      });
      return;
    }
    if (hit("data-comment-send")) {
      const input = document.querySelector("#drawer [data-comment-new]");
      const value = input ? input.value.trim() : "";
      if (!value) { drawer.errors.comment = "コメントを書いてから送ってください"; drawer.drafts.comment = input ? input.value : ""; renderDrawer(); document.querySelector("#drawer [data-comment-new]")?.focus(); return; }
      (D.comments[drawer.id] = D.comments[drawer.id] || []).push({ who: D.me, at: "10/20 10:15", body: value });
      delete drawer.errors.comment; drawer.drafts.comment = ""; renderDrawer();
      // .comment は「前のコメントを読む」や欄と同じ div の兄弟なので、:last-of-type では引けない。最後の .comment を取る
      [...document.querySelectorAll("#drawer #drawer-panel-comments .comment")].at(-1)?.scrollIntoView({ block: "nearest" }); return;
    }
    if (hit("data-close-drawer")) { closeDrawer(); return; }
    if (hit("data-drawer-due-clear")) { drawerItem().due = null; redrawAll(); toast(`${icon("check")}保存しました`); return; }
    // ストーリーの完了と取り消し（見本の中だけで、引き出しは状態を書き換える。木の行の同名のボタンはトーストだけ）。押せない理由（配下の未完了、親のエピックの完了）があるあいだは aria-disabled で、押しても何も起きない
    if ((el = hit("data-story-done")) || (el = hit("data-story-reopen"))) {
      if (el.getAttribute("aria-disabled") === "true") return;
      const st = D.stories[drawer.id], done = el.hasAttribute("data-story-done");
      st.doneAt = done ? "10/20 10:12" : null;
      redrawAll(); toast(`${icon("check")}${t("story")}の${t("done")}を${done ? "記録しました" : "取り消しました"}`);
      document.querySelector(done ? "#drawer .hanko" : "#drawer [data-story-done]")?.focus(); return;
    }
    if ((el = hit("data-epic-page"))) {
      try { sessionStorage.setItem("sq-design-epic-preview", JSON.stringify({ id: el.dataset.epicPage, epic: D.epics[el.dataset.epicPage] })); } catch { /* 保存できない場合は既存の見本を開く */ }
      return;
    }
    if ((el = hit("data-epic-id"))) {
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault();
      openDrawer(el.dataset.epicId, el, false, null, "epic");
      return;
    }
    // バックログの木のストーリーの題（?story=<ID> のリンク）は、タスクと同じ引き出しをストーリーの形で開く
    // カタログの入口（data-story-can-delete="false"）は、削除できない人の形で開く
    if ((el = hit("data-story"))) {
      // Ctrl・⌘・Shift と中ボタンは、リンクの既定（新しいタブで ?story= を開く）に任せる
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button !== 0) return;
      ev.preventDefault();
      openDrawer(el.dataset.story, el.dataset.story, false, null, "story");
      if (drawer.kind === "story" && drawer.id === el.dataset.story) { drawer.canDelete = el.dataset.storyCanDelete !== "false"; renderDrawer(); document.querySelector("#drawer [data-close-drawer]")?.focus(); }
      return;
    }
    if ((el = hit("data-drawer-mode"))) { changeDrawerMode(el.dataset.drawerMode); return; }
    if ((el = hit("data-drawer-step"))) { stepDrawer(Number(el.dataset.drawerStep), false, true); return; }
    if ((el = hit("data-delete-needs-choice"))) {
      if (el.getAttribute("aria-disabled") !== "true") { closeDialog(); toast(`${icon("check")}${t("epic")}を削除しました`); }
      return;
    }
    if (hit("data-discard-draft")) {
      const next = pendingDrawer;
      closeDialog();
      if (next?.kind === "mode") changeDrawerMode(next.mode, true);
      else if (next?.kind === "step") stepDrawer(next.delta, true, next.viaButton);
      else if (next?.kind === "open") openDrawer(next.id, next.opener, true, next.before, next.drawerKind);
      else closeDrawer(true);
      return;
    }
    // タスクはすぐ消し、知らせの「取り消す」で戻せる。配下のあるストーリーとエピックだけが確認のダイアログを持つ
    if ((el = hit("data-task-delete"))) { deleteTaskWithUndo(el.dataset.taskDelete); return; }
    if ((el = hit("data-invite-link"))) { inviteLink(el.dataset.inviteLink, el.dataset.inviteDone, false, el.dataset.inviteKind === "workspace"); return; }
    // 組織の作成: GitHub は解決した人を見せ、確かめてから作れる。作った後は組織の URL を出す
    // 管理者の指名し直しも同じ（確かめた人の表示と指名するボタンを、data-verify-panel と data-verify-submit で渡す）
    if ((el = hit("data-verify-admin"))) {
      document.getElementById(el.dataset.verifyPanel ?? "d-kv").hidden = false;
      document.getElementById(el.dataset.verifySubmit ?? "d-kb").disabled = false;
      return;
    }
    if ((el = hit("data-reassign-admin"))) {
      if (["google", "password"].includes(document.querySelector(`[data-login-via="${el.dataset.reassignAdmin}"]:checked`)?.value)) inviteLink(el.dataset.reassignAdmin, `${t("admin")}を指名しました`, true);
      else DIALOGS.adminReassigned();
      return;
    }
    // Google の指名は、組織の URL の代わりに招待の URL を出す
    if ((el = hit("data-org-create"))) {
      if (["google", "password"].includes(document.querySelector(`[data-login-via="${el.dataset.orgCreate}"]:checked`)?.value)) inviteLink(el.dataset.orgCreate, `${t("organization")}を作りました`);
      else DIALOGS.organizationCreated();
      return;
    }
    // ワークスペースを作る: 「作る」で完了の表示に替わる。「続けて作る」は、開いた要素を保ったまま空のフォームに戻す
    if ((el = hit("data-workspace-created"))) {
      const opener = dialogOpener;
      DIALOGS.workspaceCreated(document.getElementById(el.dataset.workspaceCreated).value.trim() || "保守チーム");
      dialogOpener = opener;
      return;
    }
    if (hit("data-workspace-again")) {
      const opener = dialogOpener;
      DIALOGS.createWorkspace();
      dialogOpener = opener;
      return;
    }
    if ((el = hit("data-completed-toggle"))) {
      const body = document.getElementById(el.dataset.completedToggle);
      const opened = el.getAttribute("aria-expanded") === "true";
      el.setAttribute("aria-expanded", String(!opened));
      const label = opened ? el.dataset.closed : el.dataset.opened;
      el.querySelector("span").textContent = label;
      if (el.dataset.title) el.setAttribute("aria-label", `${label}（${el.dataset.title}）`);
      if (body) body.hidden = opened;
      return;
    }
    if ((el = hit("data-tree-toggle"))) {
      const body = document.getElementById(el.dataset.treeToggle);
      const opened = el.getAttribute("aria-expanded") === "true";
      el.setAttribute("aria-expanded", String(!opened));
      el.setAttribute("aria-label", `${el.dataset.treeTitle}${opened ? "を開く" : "を閉じる"}`);
      if (body) body.hidden = opened;
      return;
    }
    if (hit("data-app-version-reload")) { location.reload(); return; }
    if ((el = hit("data-dialog"))) {
      if (el.dataset.dialog === "createTask") delete D.files.new;
      // 切り替え（自分の管理者の解除）から開くときは、確認を待つ間、切り替えを今の値のまま保つ（本番の UsersSetting と同じ）
      if (el.matches("input[type=checkbox]")) ev.preventDefault();
      DIALOGS[el.dataset.dialog](el);
      return;
    }
    if ((el = hit("data-remove-editor-file"))) {
      const found = findFile(el.dataset.removeEditorFile);
      if (found && !markdownOptions.get(found.key)?.readonly) {
        const editor = Array.from(document.querySelectorAll("textarea[data-markdown-input]")).find((input) => input.dataset.markdownInput === found.key);
        const insertion = found.f.insertion;
        let removedMarkdown = false;
        if (editor && insertion && editor.value.slice(insertion.start, insertion.start + insertion.text.length) === insertion.text) {
          editor.setRangeText("", insertion.start, insertion.start + insertion.text.length, "preserve");
          editor.dispatchEvent(new Event("input", { bubbles: true }));
          removedMarkdown = true;
        }
        D.files[found.key] = D.files[found.key].filter((file) => file !== found.f);
        redrawFiles(found.key);
        editor?.focus();
        const notice = Array.from(document.querySelectorAll("[data-editor-notice]")).find((item) => item.dataset.editorNotice === found.key);
        if (notice) notice.textContent = `${found.f.name} を添付から外しました。${removedMarkdown ? "本文の画像の記法も外しました。" : "本文はそのまま残しています。"}`;
      }
      return;
    }
    if ((el = hit("data-file"))) { DIALOGS.previewFile(el.dataset.file); return; }
    if ((el = hit("data-delete-file"))) { closeDialog(); DIALOGS.deleteFile(el.dataset.deleteFile); return; }
    if ((el = hit("data-confirm-delete-file"))) {
      const found = findFile(el.dataset.confirmDeleteFile);
      if (found) D.files[found.key] = D.files[found.key].filter((x) => x !== found.f);
      closeDialog(); redrawAll(); toast(`${icon("check")}添付ファイルを消しました`); return;
    }
    if ((el = hit("data-pick-file"))) { pickFiles(el.dataset.pickFile); return; }
    if ((el = hit("data-cancel-file"))) {
      const found = findFile(el.dataset.cancelFile);
      if (found) {
        D.files[found.key] = D.files[found.key].filter((x) => x !== found.f);
        redrawFiles(found.key);
        const editor = Array.from(document.querySelectorAll("textarea[data-markdown-input]")).find((input) => input.dataset.markdownInput === found.key);
        if (editor) {
          editor.focus();
          const notice = Array.from(document.querySelectorAll("[data-editor-notice]")).find((item) => item.dataset.editorNotice === found.key);
          const action = found.f.state === "error" ? "エラー表示を閉じました" : found.f.snapshot ? "進捗表示の見本を閉じました" : "アップロードをやめました";
          if (notice) notice.textContent = `${found.f.name} の${action}。本文はそのまま残しています。`;
        }
      }
      return;
    }
    if (ev.target.closest("#d-plan-submit")) {
      const submit = document.getElementById("d-plan-submit");
      if (planSubmitting || submit.getAttribute("aria-disabled") === "true") return;
      const custom = document.querySelector('input[name="d-p"]:checked')?.value === "custom";
      let firstInvalid = null;
      for (const id of ["d-p-members", "d-p-size"]) {
        const input = document.getElementById(id);
        const invalid = custom && (input.value === "" || !input.validity.valid);
        input.setAttribute("aria-invalid", String(invalid));
        input.setAttribute("aria-describedby", `${id}-hint${invalid ? ` ${id}-error` : ""}`);
        input.closest(".field").classList.toggle("is-invalid", invalid);
        document.getElementById(`${id}-error`).hidden = !invalid;
        if (invalid && !firstInvalid) firstInvalid = input;
      }
      if (firstInvalid) { firstInvalid.focus(); return; }
      // 見本は通信をしない。短い疑似送信で、本番と同じ読み取り専用の入力と閉じられない状態を示す。
      planSubmitting = true;
      for (const input of document.querySelectorAll("#d-p-members, #d-p-size")) input.readOnly = true;
      for (const button of document.querySelectorAll("#dialog button")) button.setAttribute("aria-disabled", "true");
      submit.textContent = "変えています";
      setTimeout(() => {
        planSubmitting = false;
        closeDialog();
        toast(`${icon("check")}「くもラボ」のプランを変えました`);
      }, 400);
      return;
    }
    if ((el = hit("data-close-dialog")) || (ev.target.id === "dialog" && !dialogOnlyButtons)) {
      const msg = el && el.dataset.toast; closeDialog(); if (msg) toast(`${icon("check")}${esc(msg)}`);
      // ストーリーの引き出しの「⋯」から削除したら、引き出しも閉じる（本番の deleteFinished）
      if (el && isTreeDrawer() && drawer.id && el.dataset.closeTreeDrawer === `${drawer.kind}:${drawer.id}`) closeDrawer(true);
      return;
    }
    if ((el = hit("data-toast"))) {
      // data-toast-action があれば、文の後ろに操作のボタンを付ける（押すとそのトーストを消す）
      toast(`${icon("check")}${esc(el.dataset.toast)}`, el.dataset.toastAction);
      return;
    }
    if ((el = hit("data-toast-dismiss"))) { el.closest(".toast")?.remove(); return; }
    if (hit("data-assist-open") && assistAllowed()) { openAssist(assist.open === "panel" ? "panel" : "palette"); return; }
    if ((el = hit("data-assist-ask"))) { askAssist(el.dataset.assistAsk); return; }
    if (hit("data-assist-ctx")) { assist.ctxOff = !assist.ctxOff; document.querySelectorAll("#assist-palette .assist-context, #assist-panel .assist-context").forEach((c) => (c.outerHTML = assistCtx())); document.querySelector(`#assist-input-${assist.open}`)?.focus(); return; }
    if (hit("data-assist-panel")) { assist.open = "panel"; renderAssist(); focusAssist(); return; }
    if (hit("data-assist-close")) { closeAssist(); return; }
    if (hit("data-assist-clear")) { assist.msgs = []; renderAssist(); document.getElementById("assist-input-panel")?.focus(); return; }
    if ((el = hit("data-assist-run"))) { runAssist(+el.dataset.assistRun); return; }
    if ((el = hit("data-assist-cancel"))) { assist.msgs[+el.dataset.assistCancel].confirm.state = "cancel"; renderThread(false); document.querySelector(`#assist-input-${assist.open}`)?.focus(); return; }
    if ((el = hit("data-assist-more"))) {
      const i = +el.dataset.assistMore;
      assist.msgs[i].confirm.more = true; renderThread(false);
      document.querySelector(`[data-assist-row="${i}:${CONFIRM_FOLD}"]`)?.focus(); return;
    }
    if ((el = hit("data-assist-retry"))) { const prev = assist.msgs[+el.dataset.assistRetry - 1]; if (prev) askAssist(prev.text); return; }
    if (ev.target.id === "assist-palette") { closeAssist(); return; }
    if ((el = hit("data-task"))) {
      ev.preventDefault();
      // パレットは、別のタスクを開くと決まってから閉じる（書きかけの確認で「書き続ける」なら、パレットと検索を残す）
      openDrawer(el.dataset.task, el.dataset.task, false, () => { if (assist.open === "palette") closeAssist(); }); return;
    }
  });
  document.addEventListener("submit", (ev) => {
    if (!ev.target.matches("[data-assist-form]")) return;
    ev.preventDefault();
    const input = ev.target.querySelector("input");
    if (askAssist(input.value)) input.value = "";
  });
  document.addEventListener("change", (ev) => {
    if (ev.target.matches("[data-pick-theme]")) setTheme(ev.target.value);
    if (ev.target.matches("[data-assist-row]")) {
      const [i, j] = ev.target.dataset.assistRow.split(":").map(Number);
      assist.msgs[i].confirm.rows[j].on = ev.target.checked;
      renderThread(false);
      document.querySelector(`[data-assist-row="${i}:${j}"]`)?.focus();
    }
  });
  document.addEventListener("keydown", (ev) => {
    // 運用者の画面（上の帯にボタンがない）では開かない
    const overlay = !document.getElementById("dialog")?.hidden;
    // Ctrl+K（⌘K）は上の帯の検索へ移る。アシスタントはボタンだけで開く
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "k" && !overlay && navSearch.input()) {
      ev.preventDefault();
      if (document.activeElement !== navSearch.input()) navSearch.opener = document.activeElement;
      navSearch.expand(true); navSearch.input().focus(); navSearch.input().select(); navSearch.render(); return;
    }
    if (ev.target.id === "nav-search-input" && navSearch.key(ev)) return;
    // 行の「⋯」のメニュー、「/」の小窓、空の行は、それぞれのキーを先に受け持つ
    if (rowMenuKey(ev) || slashKey(ev) || draftKey(ev)) return;
    if (ev.key === "Enter" && !ev.isComposing && ev.keyCode !== 229 && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey
      && ev.target.matches && ev.target.matches("textarea[data-slash]") && continueList(ev.target)) { ev.preventDefault(); return; }
    // タブは左右の矢印キーと Home、End で移り、移った先を選ぶ
    if (ev.target.matches && ev.target.matches('#drawer [role="tab"]') && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
      const tabs = [...ev.target.closest('[role="tablist"]').querySelectorAll('[role="tab"]')];
      const at = tabs.indexOf(ev.target);
      const next = ev.key === "Home" ? 0 : ev.key === "End" ? tabs.length - 1 : (at + (ev.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      ev.preventDefault(); setDrawerTab(tabs[next].dataset.tab); return;
    }
    if (ev.key === "Enter" && !ev.isComposing && ev.keyCode !== 229 && ev.target.matches && ev.target.matches("input[data-drawer-input]")) {
      ev.preventDefault(); commitDrawerField(ev.target.dataset.drawerInput); return;
    }
    // [ が前、] が次。文字を打つ場所の中、日本語の変換中、Ctrl・⌘・Alt 付き、押しっぱなしの繰り返しでは移らない（ページ全体では drawerAdjacent が null）
    if ((ev.key === "[" || ev.key === "]") && drawer.id && !overlay && !ev.isComposing && ev.keyCode !== 229 && !ev.repeat
      && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !isTypingTarget(ev.target)) {
      if (drawerAdjacent()) { ev.preventDefault(); stepDrawer(ev.key === "[" ? -1 : 1); }
      return;
    }
    if (ev.key !== "Escape" || ev.isComposing || ev.keyCode === 229) return;
    if (orgMenuOpen) { ev.preventDefault(); ev.stopPropagation(); closeOrgMenu(); return; }
    if (accountMenuOpen) { ev.stopPropagation(); closeAccountMenu(); return; }
    if (dialogOnlyButtons && !document.getElementById("dialog")?.hidden) return;
    if (closeDialog()) return;
    if (assist.open === "palette") { closeAssist(); return; }
    if (drawer.id) {
      // 保存していない書きかけのある欄の Esc は、保存した値に戻す。戻すものが無ければ、引き出しを閉じる（書きかけは確かめる）
      if (ev.target.dataset && ev.target.dataset.drawerInput && revertDrawerField(ev.target)) return;
      // ページ全体は、引き出しの外（左のメニューなど）にフォーカスがあるときの Esc で閉じない
      if (renderedDrawerMode() === "page" && ev.target !== document.body && !ev.target.closest("#drawer")) return;
      closeDrawer(); return;
    }
    if (assist.open === "panel" && ev.target.closest && ev.target.closest("#assist-panel")) closeAssist();
  });
  // 見本の中だけの、上げる動き。ファイルを選ぶかドラッグすると、進みを出してから一覧に加える
  let uploads = 0;
  function redrawFiles(key) {
    document.querySelectorAll(`[data-files-for="${key}"]`).forEach((el) => {
      const opts = JSON.parse(el.dataset.filesOpts || "{}");
      el.outerHTML = attachments(key, opts);
    });
  }
  // 選んだ（またはドラッグした）ファイルを1つずつ加える。files が無ければ見本の作り物を1つ加える（3つ目ごとに大きすぎる録画）
  const fmtSize = (n) => (n >= 1048576 ? `${(Math.ceil(n / 104857.6) / 10).toFixed(1)} MB` : `${Math.min(1023, Math.max(1, Math.ceil(n / 1024)))} KB`);
  const fileKind = (mime) => (/^image\/(png|jpeg|gif|webp)$/.test(mime) ? "image" : /^video\/(mp4|webm)$/.test(mime) ? "video" : "file");
  const nowLabel = () => { const d = new Date(); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  function fakeUpload(key, files) {
    if (!files || !files.length) return; // ファイルでないものを落としたときは何もしない
    const editorOptions = markdownOptions.get(key);
    if (editorOptions?.readonly || editorOptions?.quota) return;
    const picked = Array.from(files);
    const editor = Array.from(document.querySelectorAll("textarea[data-markdown-input]")).find((el) => el.dataset.markdownInput === key);
    let insertionAt = editor?.selectionStart || 0;
    let pending = picked.length, done = 0;
    const finish = () => { if (--pending === 0 && done) toast(`${icon("check")}${done} 件を添付しました`); };
    picked.forEach((file) => {
      uploads += 1;
      const base = { name: file.name, type: fileKind(file.type), size: fmtSize(file.size) };
      const reject = file.size === 0 ? "空のファイルは添付できません" : file.size > 52428800 ? `50 MB を超えているため添付できません（${base.size}）` : null;
      const f = reject
        ? { id: `n${uploads}`, ...base, state: "error", error: reject }
        : { id: `n${uploads}`, ...base, who: D.me, at: nowLabel(), state: "uploading", pct: 0 };
      (D.files[key] = D.files[key] || []).push(f);
      redrawFiles(key);
      if (f.state !== "uploading") { finish(); return; }
      const timer = setInterval(() => {
        if (!findFile(f.id)) { clearInterval(timer); finish(); return; }
        f.pct = Math.min(100, f.pct + 25);
        if (f.pct === 100) {
          clearInterval(timer); delete f.state; done += 1;
          if (editor?.isConnected && f.type === "image") {
            const alt = f.name.replace(/[\\[\]`*_<>]/g, "\\$&").replace(/[\r\n]/g, " ");
            const markdown = `![${alt}](${f.id})`;
            const at = Math.min(insertionAt, editor.value.length);
            editor.setRangeText(markdown, at, at, "preserve");
            insertionAt = at + markdown.length;
            editor.dispatchEvent(new Event("input", { bubbles: true }));
            f.insertion = { start: at, text: markdown };
          }
          finish();
        }
        redrawFiles(key);
      }, 350);
    });
  }
  // 「ファイルを選ぶ」は、複数を選べる選択欄を開く
  const picker = document.createElement("input");
  picker.type = "file"; picker.multiple = true; picker.hidden = true; picker.tabIndex = -1;
  let pickerKey = null;
  picker.addEventListener("change", () => { if (pickerKey && picker.files.length) fakeUpload(pickerKey, picker.files); picker.value = ""; });
  document.body.appendChild(picker);
  function pickFiles(key) { pickerKey = key; picker.click(); }
  // ファイルのドラッグだけを扱う（行やカードの並べ替えのドラッグには触れない）。受けるのは .dropzone[data-drop] だけ。
  // 並べ替えの行も data-drop（落とす位置の印）を持つので、[data-drop] だけでは拾わない。
  // 落とし先の外では dropEffect を none にして落とせないことを示し、それでも落とされたら drop を打ち消す。
  // ページが受けないと、ブラウザが落としたファイルを開いてページが離れるため
  const isFileDrag = (ev) => Boolean(ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes("Files"));
  const fileZone = (ev) => {
    const zone = ev.target.closest ? ev.target.closest(".dropzone[data-drop], textarea[data-markdown-input]") : null;
    const key = zone && (zone.dataset.drop || zone.dataset.markdownInput);
    const opts = markdownOptions.get(key);
    return opts?.readonly || opts?.quota ? null : zone;
  };
  let overZone = null;
  document.addEventListener("dragover", (ev) => {
    if (!isFileDrag(ev)) return;
    ev.preventDefault();
    const zone = fileZone(ev);
    if (overZone && overZone !== zone) overZone.classList.remove("is-over");
    overZone = zone;
    if (!zone) { ev.dataTransfer.dropEffect = "none"; return; }
    ev.dataTransfer.dropEffect = "copy"; zone.classList.add("is-over");
  });
  document.addEventListener("dragleave", (ev) => {
    if (!isFileDrag(ev)) return;
    const zone = fileZone(ev);
    if (zone && !zone.contains(ev.relatedTarget)) { zone.classList.remove("is-over"); if (overZone === zone) overZone = null; }
  });
  document.addEventListener("drop", (ev) => {
    if (!isFileDrag(ev)) return;
    ev.preventDefault();
    const zone = fileZone(ev);
    if (overZone) { overZone.classList.remove("is-over"); overZone = null; }
    if (zone) fakeUpload(zone.dataset.drop || zone.dataset.markdownInput, ev.dataTransfer.files);
  });

  document.addEventListener("input", (ev) => {
    const key = ev.target.dataset && ev.target.dataset.markdownInput;
    if (!key) return;
    const before = markdownDrafts.get(key) ?? markdownOptions.get(key)?.value ?? "";
    const after = ev.target.value;
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let suffix = 0;
    while (suffix < before.length - start && suffix < after.length - start && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    const end = before.length - suffix;
    const delta = after.length - before.length;
    for (const file of filesOf(key)) {
      if (!file.insertion) continue;
      if (end <= file.insertion.start) file.insertion.start += delta;
      else if (start < file.insertion.start + file.insertion.text.length) delete file.insertion;
    }
    markdownDrafts.set(key, after);
  });
  // ファイル名だけのメタデータは差し込まず、一緒にコピーした本文は選択範囲へ残す。
  document.addEventListener("paste", (ev) => {
    const key = ev.target.dataset && ev.target.dataset.markdownInput;
    if (!key || !ev.clipboardData?.files.length) return;
    ev.preventDefault();
    if (markdownOptions.get(key)?.readonly) return;
    const text = ev.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    const fileNames = Array.from(ev.clipboardData.files, (file) => file.name).join("\n");
    const comparableText = text.normalize("NFC");
    const comparableNames = fileNames.normalize("NFC");
    if (text && comparableText !== comparableNames && comparableText !== `${comparableNames}\n`) {
      ev.target.setRangeText(text, ev.target.selectionStart, ev.target.selectionEnd, "end");
      ev.target.dispatchEvent(new Event("input", { bubbles: true }));
    }
    fakeUpload(key, ev.clipboardData.files);
  });

  const extraRedraws = [];
  function redrawAll() { redraw(); extraRedraws.forEach((fn) => fn()); if (assist.open) renderAssist(); }

  // ---- テーマの切り替え（シンプル（自動）→ シンプル（ライト）→ シンプル（ダーク）） ----
  // 値は DB の列挙と同じ。null は自分で選んでいない状態で、シンプル（自動）として出す。
  // 本番では、ユーザーが選んだテーマを data-theme に入れる
  const THEMES = ["simple", "simple_light", "simple_dark"];
  const THEME_LABEL = { simple: "シンプル（自動）", simple_light: "シンプル（ライト）", simple_dark: "シンプル（ダーク）" };
  const THEME_NOTE = {
    simple: "業務の道具として落ち着いた見た目。OS のライトとダークに合わせる",
    simple_light: "業務の道具として落ち着いた見た目。いつも明るい地",
    simple_dark: "業務の道具として落ち着いた見た目。いつも暗い地",
  };
  let theme = null;
  try { theme = localStorage.getItem("sq-design-theme"); } catch (e) { /* なくても動く */ }
  if (!THEMES.includes(theme)) theme = null;
  function applyTheme() {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    document.querySelectorAll("[data-theme-label]").forEach((el) => (el.textContent = `テーマ: ${THEME_LABEL[theme || "simple"]}`));
    // 選んでいない状態はシンプル（自動）として示す
    document.querySelectorAll("[data-pick-theme]").forEach((el) => {
      el.checked = el.value === (theme || "simple");
    });
  }
  function cycleTheme() { setTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]); }
  function setTheme(v) {
    theme = THEMES.includes(v) ? v : null;
    try { theme ? localStorage.setItem("sq-design-theme", theme) : localStorage.removeItem("sq-design-theme"); } catch (e) { /* 同上 */ }
    applyTheme();
  }

  // お試しの停止予定。期限の翌日の UTC 0 時をブラウザの時刻で出す（本番の formatTrialStopDateTime と同じ）。
  function formatTrialStopDateTime(endsOn) {
    const date = new Date(`${endsOn}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return new Intl.DateTimeFormat("ja-JP", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(date).replace(/\s/, "\u00a0");
  }

  // ⌘（Windows と Linux は Ctrl）を約 0.3 秒押し続けた間だけ、ショートカットを持つもの（aria-keyshortcuts があるもの）の角にキーを出す。
  // 見た目だけで、押したキーも動作も変えない（読み上げは aria-keyshortcuts がすでに伝える）。ほかのキーが押されたら出さず、離すと消す。
  // 本番ではこの対象を「ショートカットの仕組み」の登録から引く（ボタンに直に属性を書かない）。
  const keyHints = {
    mac: /Mac|iPhone|iPad/.test(navigator.platform || ""),
    delay: 300,
    timer: 0,
    layer: null,
    modKey() { return this.mac ? "Meta" : "Control"; },
    // aria-keyshortcuts の「Control+K Meta+K」から、この環境のキーを取り、見せる文字にする（⌘K、Ctrl K、[）
    text(el) {
      const mod = this.modKey();
      const keys = (el.getAttribute("aria-keyshortcuts") || "").split(/\s+/).filter(Boolean);
      const pick = keys.find((k) => k.startsWith(`${mod}+`)) || keys.find((k) => !k.includes("+"));
      if (!pick) return "";
      return pick.includes("+") ? (this.mac ? `⌘${pick.split("+").pop()}` : `Ctrl ${pick.split("+").pop()}`) : pick;
    },
    blocked() {
      return matchMedia("(hover: none)").matches || !document.getElementById("dialog")?.hidden;
    },
    show() {
      this.timer = 0;
      if (this.blocked()) return;
      const layer = document.createElement("div");
      layer.className = "key-hints"; layer.setAttribute("aria-hidden", "true");
      const seen = new Set();
      for (const el of document.querySelectorAll("[aria-keyshortcuts]:not([aria-disabled='true'])")) {
        const host = el.closest(".nav-search") || el;
        const rect = host.getBoundingClientRect();
        const label = this.text(el);
        if (!label || !rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth || seen.has(host)) continue;
        seen.add(host);
        const kbd = document.createElement("kbd");
        kbd.className = "kbd key-hint"; kbd.textContent = label;
        // 右端を丸め、キーの幅（文字数からの見積もり）の分だけ左も内側に寄せる
        const width = label.length * 8 + 16;
        kbd.style.left = `${Math.max(Math.min(rect.right + 6, innerWidth - 4), width + 4)}px`;
        kbd.style.top = `${Math.max(rect.top, 22)}px`;
        layer.append(kbd);
      }
      if (layer.children.length) { this.layer = layer; document.body.append(layer); }
    },
    hide() {
      clearTimeout(this.timer); this.timer = 0;
      this.layer?.remove(); this.layer = null;
    },
  };
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== keyHints.modKey()) { keyHints.hide(); return; }
    if (ev.repeat || keyHints.timer || keyHints.layer) return;
    if (ev.altKey || ev.shiftKey || (keyHints.mac ? ev.ctrlKey : ev.metaKey)) return;
    keyHints.timer = setTimeout(() => keyHints.show(), keyHints.delay);
  });
  document.addEventListener("keyup", (ev) => { if (ev.key === keyHints.modKey()) keyHints.hide(); });
  // ? で、ショートカットの一覧を開く。入力欄の中、日本語の変換中、ダイアログが開いている間は開かない（本番は登録の既定で振り分ける）
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "?" || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing || ev.keyCode === 229 || ev.defaultPrevented) return;
    if (ev.target.closest?.("input, textarea, select, [contenteditable]") || !document.getElementById("dialog")?.hidden) return;
    ev.preventDefault(); DIALOGS.shortcutHelp();
  });
  window.addEventListener("blur", () => keyHints.hide());
  window.addEventListener("resize", () => keyHints.hide());
  document.addEventListener("scroll", () => keyHints.hide(), true);
  document.addEventListener("pointerdown", () => keyHints.hide(), true);

  window.SQ = {
    createSheetHtml, mobileTabsHtml, favoriteButtonHtml, favoritesNavHtml, favoriteRetryHtml, favoriteBackgroundHtml,
    formatTrialStopDateTime,
    first, firstHref, firstSteps, emptyState, art,
    D, t, brandMark, brandSymbol, googleMark, githubMark, THEMES, THEME_LABEL, THEME_NOTE, esc, icon, issueTypeIcon, storyIconType, md, sumPts, cycleTheme, setTheme, applyTheme, mount,
    onRedraw: (fn) => extraRedraws.push(fn), openDrawer, drawerHtml, drawerState: drawer, flashRow,
    user, task, tasksWhere, repoTag, categoryTag, sprintTag, repoPicker, sprintLabel, colName, categoryOf, storyPts, epicPts, dueOf,
    attrChipExamples, avatar, avatarOf, SAMPLE_PHOTO, BROKEN_PHOTO, pts, dueChip, taskDue, sourceKey, issueKey, entry, rowMenu, orderItems, draftRow, draftKindRow, draftAttrs, attrChip, book, section, foldedSection, pane, paneList, newsList, dashboard, activity, activityLoading, activityFailed, activityEmptyNoWorkspace, wikiTree, wikiCrumbs, wikiHit, pageHead, mobilePageHead,
    narrowDisclosure, popover, card, board, boardToolbar, treeStory, treeEpic, gantt, ganttStepNav, ganttToolbar, ganttFilterToolbar, ganttLegend, ganttBar, ganttResolve, completedTasks, sprintNotice, progress, load, capacityRows,
    openDialog, closeDialog, toast, miniCap, redraw: () => redrawAll(), DIALOGS, loginTarget, orgMenuHtml, workspaceListHtml, accountMenuHtml, breadcrumbHtml,
    filesOf, fileThumb, fileRow, dropzone, attachments, markdownEditor, markdownToolbarHtml, mdBody, markdownSample, meter, storageBytes,
    PROVIDER, ASSIST_KEY, assistMsg, assistBlocked, assistSuggest, openAssist,
    enableAssistOnCatalog: () => { assistOnCatalog = true; },
  };
})();
