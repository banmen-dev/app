// 画面の言葉の辞書。キーごとにスクラムの言葉の文字列を1つ持つ。
// 画面の文言は、直に書かずにこの辞書を通して出す。
// 見本の design/kit.js の DICT にあるキーは、同じ中身を持つ（scripts/design-parity.test.ts が突き合わせる）。
// 語順や記号を含む文は、{名前} の置き換えを持つ1項目にする（format で埋める）。
// 読むのは画面（src/lib）と scripts/ のテスト。テストは Node の型の除去で読むので、enum を使わない。

// 辞書の型の検査。文字列でない項目は、ここで型エラーになる
// （src/shared/vocabulary.typecheck.ts が、文字列でないときに落ちることを確かめる）
export function defineDictionary<const T extends Record<string, string>>(entries: T): T {
  return entries;
}

export const dictionary = defineDictionary({
  avatarTitle: 'プロフィール画像',
  avatarDescription: 'この組織だけで使う画像。PNG、JPEG、WebP を選び、正方形に切り抜いて上げます。',
  avatarChoose: '画像を選ぶ',
  avatarRemove: '外す',
  avatarUpload: '上げる',
  avatarCancel: 'やめる',
  avatarCropTitle: 'プロフィール画像を切り抜く',
  avatarCropHint:
    '正方形の枠の中が上がります。画像をドラッグして位置を合わせます。移動ボタンにフォーカスすると矢印キーでも範囲を動かせます。',
  avatarCropArea: '切り抜きの範囲',
  avatarCropPosition: '中心の位置: 横 {x}%、縦 {y}%',
  avatarCropMove: '切り抜きの範囲を動かす',
  avatarCropLeft: '範囲を左へ',
  avatarCropRight: '範囲を右へ',
  avatarCropUp: '範囲を上へ',
  avatarCropDown: '範囲を下へ',
  avatarCropZoom: '拡大率',
  avatarCropZoomValue: '{value}倍',
  avatarTypeInvalid: 'PNG、JPEG、WebP の画像を選んでください。SVG、GIF や画像でないファイルは使えません。',
  avatarSourceTooLarge: '元の画像は{max}MiB以下にしてください。',
  avatarDecodeFailed: '画像を読み込めませんでした。別の画像を選んでください。',
  avatarOutputTooLarge: '切り抜いた画像が{max}KiBを超えました。別の画像を選んでください。',
  avatarRejected:
    '画像を上げられませんでした。PNG、JPEG、WebP の静止画で、{bytes}KiB・縦横{pixels}px以下の画像が使えます。',
  avatarSaveFailed: 'プロフィール画像を変更できませんでした。もう一度試してください。',
  avatarSaving: '画像を変更しています',
  avatarReading: '画像を読み込んでいます',
  avatarSaved: 'プロフィール画像を上げました。',
  avatarRemoved: 'プロフィール画像を外しました。',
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
  sprintNamingExpansionWarning:
    '次の開始日の名前が{max}字を超えるため、自動入力できません。このルールは保存できます。必要ならルールを短くしてください。',
  sprintNamingNumberRefreshed: '次の番号を最新の値（{number}）に更新しました。',
  sprintNamingUnchanged: '保存した内容から変わっていません。',
  sprintNamingUnavailable: '保存できませんでした。操作できない状態のため、画面を読み直します。',
  sprintNamingLoadFailed: '命名ルールを読み込めませんでした。もう一度試してください。',
  sprintNamingSave: '保存する',
  sprintNamingSaving: '保存しています',
  sprintNamingSaved: '{sprint}の命名ルールを保存しました。',
  sprintNamingFailed: '命名ルールを保存できませんでした。入力を残してあります。もう一度試してください。',
  issueKeyLabel: '課題 ID',
  issueKeyExactMatch: '課題 ID の完全一致',
  issueSourceKey: '取り込み元: {key}',
  issuePrefixTitle: '課題 ID',
  issuePrefixDescription: '課題に接頭辞と連番を付けます。設定すると既存の課題にも番号が付きます。',
  issuePrefixLabel: '接頭辞',
  issuePrefixHint: '英大文字 2〜10 字。例: SCRUM。設定後は変更できません。',
  issuePrefixInvalid: '英大文字 2〜10 字で入力してください。',
  issuePrefixReview: '設定を確認する',
  issuePrefixConfirmTitle: '課題 ID の接頭辞を設定しますか？',
  issuePrefixConfirmText:
    '接頭辞を {prefix} に設定し、既存の課題にも {prefix}-1 から番号を付けます。設定後は変更できません。',
  issuePrefixConfirm: '接頭辞を設定する',
  issuePrefixEmpty: '未設定',
  issuePrefixSaving: '接頭辞を設定しています。',
  issuePrefixSaved: '課題 ID の接頭辞を設定しました。',
  issuePrefixTaken: '組織内の別のワークスペースがこの接頭辞を使っています。',
  issuePrefixAlreadySet: '接頭辞は既に設定されています。',
  issuePrefixUnavailable: '今の状態では接頭辞を設定できません。',
  issuePrefixFailed: '接頭辞を設定できませんでした。入力を残してあります。もう一度試してください。',

  billingTitle: '請求管理者',
  billingRemoveFor: '{name}の請求管理者を解除する',
  billingAcceptFor: '{name}の請求管理者の指名を承諾する',
  billingDeclineFor: '{name}の請求管理者の指名を辞退する',
  billingInvitationEmpty: '届いた請求の指名はありません。',
  billingNominationHint:
    '指名元の権限が解除された指名や、最初の担当者が承諾した後に残った初回指名は、同じアカウントIDで指名し直してください。',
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
  // 解約かお試しの期限切れで止まった組織を、請求管理者がプランを買い直して自動で再開する（#1907）。ボタンは Checkout のダイアログを開く
  billingRepurchaseAction: 'プランを買い直す',
  billingRepurchaseNote: '支払いが済むと、{organization}は使えるようになります。',
  // Stripe のカスタマーポータル（支払い方法、請求書と領収書、解約、プランの変更。#1903）。顧客が結ばれた組織の請求の画面に出す。
  // サブスクリプションがあれば、プランの変更もポータルで行う（「プランを変える」の Checkout は出さない）
  billingPortalAction: '支払いを管理する',
  billingPortalNote: '支払い方法、請求書と領収書、解約は Stripe の画面で行います。',
  billingPortalEmailNote:
    '請求のメールの送り先も Stripe の画面で変えます。担当を引き継いだら、自分のメールアドレスに変えてください。',
  billingPortalPlanNote: 'プランの変更も Stripe の画面で行います。',
  billingPortalFailed: '支払いの管理の画面を開けませんでした。もう一度試してください。',

  delegateeEmptyText: 'サブタスクの引き出しで新しい名前を入力すると、名簿に追加できます。',
  delegateeAssignFailed: '依頼先を変更できませんでした。サブタスクの状態や名簿を確認し、もう一度選んでください。',
  delegateeAssignUnavailable:
    '依頼先またはサブタスクの状態が変わった可能性があります。名簿とサブタスクを確認して、もう一度試してください。',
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
  delegateeDeleteText:
    '「{name}」を名簿から削除し、未完了のサブタスクから外します。元には戻せません。完了したサブタスクには名前が残ります。',
  delegateeFailed: '依頼先を更新できませんでした。名前の重複や名簿の上限を確認し、もう一度試してください。',
  delegateeLoadFailed: '依頼先を読み込めませんでした',
  delegateeRefreshFailed: '依頼先の一覧を更新できませんでした',
  delegateeEmpty: '依頼先はまだありません',
  delegateeDesc: 'サブタスクの引き出しで足した依頼先の名前を直したり、削除できます。',
  delegateeBusy: '保存しています',
  delegateeInvalid: '名前は1〜50文字で入力してください。改行や制御文字は使えません。',

  createSheet: '起票',
  createSheetOpenFailed: '起票を開けませんでした。画面を読み直して、もう一度試してください。',
  createSheetReloadFailed: '作成済みですが、一覧を読み直せませんでした。画面を開き直してください。',
  createKind: '作る種類',
  createSheetCreated: '{kind}「{title}」を作りました',
  createSheetOpen: '作ったものを開く',
  createChoicesFailed: '属性を読み込めませんでした。もう一度試してください。',
  createSheetUnavailable: '作る先が終了しているか、書き込む権限がありません。書いた内容は写して残せます。',
  createSheetConflict: '親が完了した可能性があります。親を選び直してください。',
  createSheetGone: '親や担当が見つかりません。属性を読み直して選び直してください。',
  createSheetFailed: '作れませんでした。入力を残しています。もう一度試してください。',

  favorites: 'お気に入り',
  favoriteAdd: 'お気に入りにする',
  favoriteRemove: 'お気に入りから外す',
  favoriteLimit: 'お気に入りは20件までです。登録した対象の星を外してから追加してください。',
  favoriteLoadFailed: 'お気に入りを読み込めませんでした。',
  favoriteFailed: 'お気に入りを変更できませんでした。もう一度お試しください。',
  favoritesEmpty: 'お気に入りはまだありません',
  favoritesEmptyText: '{task}、{story}、{epic}、Wiki のページの星を押すと、ここに並びます。',
  favoriteKindWikiPage: 'Wiki のページ',

  onboardingBlockedTitle: '利用開始を再開できません',
  onboardingStart: '利用開始の設定',
  onboardingProfileInvalid:
    '表示する名前は1〜100文字、肩書きは100文字以内で入力してください。改行や制御文字は使えません。',
  onboardingProfileFailed: 'プロフィールを保存できませんでした。入力を残したまま、もう一度試せます。',
  onboardingSaving: '保存しています',
  onboardingPersonalUrlSaved: '作成済みの個人用URLです。あとから変更できません。',
  onboardingProfileSaved: '作成済みの個人用URLです。あとから変更できません。プロフィールは保存済みです。',
  onboardingPersonalUrlLiveHint:
    '自分だけで使う場所のURLです。半角の英小文字・数字・ハイフンで2〜40文字。あとから変更できません。',
  onboardingTeamUnavailable:
    'このチームの利用開始を再開できません。ダッシュボードに戻り、権限とワークスペースを確認してください。',
  onboardingWorkspaceFailed:
    'チームは作成済みですが、招待先のワークスペースを作れませんでした。もう一度試してください。',
  onboardingEmailsInvalid: 'Googleでログインするメールアドレスを、カンマか改行で区切って1〜20件入力してください。',
  onboardingInvitationsFailed:
    '一部の招待を作成できませんでした。作成済みのリンクは残しています。入力を確認してもう一度試してください。',
  onboardingOpenTeam: 'チームの組織を開く',
  onboardingCopyFailed: 'コピーできませんでした。表示されたURLを選択してコピーしてください。',
  onboardingPersonalUnavailable: '作成済みの自分用の組織に入れません。ダッシュボードで状態を確認してください。',
  onboardingReturnOrganizations: 'ダッシュボードに戻る',
  onboardingInviteChoiceLiveNote:
    '個人用はこのまま使い始められます。チームで使う場合は、組織と招待先のワークスペースを作ります。チーム利用はあとからでも始められます。',
  onboardingStartPersonal: '個人用で使い始める',
  onboardingTeamCreateNote:
    'チームの{organization}を作成します。ベータの間は無料で、期限はありません。招待先のワークスペースも用意します。',
  onboardingCreateTeam: '組織を作って進む',
  onboardingInviteLiveLead: 'Googleアカウントで参加するメンバーの招待リンクを作りましょう。',
  onboardingGoogleEmails: '招待するGoogleアカウントのメールアドレス',
  onboardingInviteLiveNote:
    'カンマか改行で区切って20件まで。メールは送信しません。作成したURLを本人に共有してください。再発行すると同じ宛先の古いURLは使えなくなります。',
  onboardingCreateInvites: '招待リンクを作成',
  onboardingCopyLink: '招待リンクをコピー',
  onboardingInviteSecrets:
    'このページを離れると、作成した招待URLは再表示できません。本人に共有するまで、このページを開いたままにしてください。',
  onboardingInvitationFailed: '招待を作成できませんでした。',
  onboardingCopied: '{email} の招待リンクをコピーしました。',
  onboardingStartTeam: 'チームで使い始める',
  onboardingInviteChoice: 'チームメイトを招待',
  onboardingPersonalUrl: '個人用のURL',
  onboardingPersonalUrlHint:
    '自分用の場所のURLです。チーム利用の有無にかかわらず使います。この見本では作成されません。',
  onboardingTeamUrl: 'チーム用のURL',
  onboardingInviteChoiceLead: '個人用の準備ができました。チームメイトも招待しますか？',
  onboardingInviteChoiceNote:
    'チームで使う場合は、チームの組織を作ってメンバーを招待します。チーム利用はあとからでも始められます。',
  onboardingNoTeam: '今は招待せずに見本を終える',
  onboardingAddTeam: 'チームを作って招待する',
  onboardingPreview: '利用開始のプレビュー',
  onboardingOpen: '利用開始の流れを見る（プレビュー）',
  onboardingDisclosure: '操作できるデザインの見本です。入力は保存されず、登録・送信・外部接続は行われません。',
  onboardingExit: 'プレビューを閉じる',
  onboardingStep: '{total} ステップ中 {current}',
  onboardingAccount: 'Banmen をはじめる',
  onboardingAccountLead: 'チームの仕事を、一歩ずつ前へ。まずはアカウントを選びましょう。',
  onboardingOrganization: '{organization}を作成',
  onboardingOrganizationLead: 'チームが集まる場所に、名前を付けましょう。',
  onboardingProfile: 'プロフィールを設定',
  onboardingProfileLead: '表示する名前を決めましょう。',
  onboardingInvite: 'チームメイトを招待',
  onboardingInviteLead: '一緒に仕事を進める仲間を迎えましょう。',
  onboardingGoogle: 'Google で続ける（見本）',
  onboardingGithubAccount: 'GitHub で続ける（見本）',
  onboardingAuthNote: 'このボタンは次の見本に進みます。外部サービスでのログインは始まりません。',
  onboardingOrganizationName: '{organization}の名前',
  onboardingOrganizationExample: 'ひばり工房',
  onboardingUrlHint: 'URL の表示例です。このアドレスは作成されません。',
  onboardingOrganizationNote:
    '本登録では、{organization}を作るとすぐに使い始められます（ベータの間は無料で、期限はありません）。この見本では作成も課金も行いません。',
  onboardingCreatePreview: '作成後の画面を見る',
  onboardingName: '表示する名前',
  onboardingNameExample: 'ユイ',
  onboardingJob: '役割・肩書き（任意）',
  onboardingJobExample: 'ソフトウェアエンジニア',
  onboardingProfileNote: '名前と肩書きの入力例です。画像の変更とプロフィールの保存は行いません。',
  onboardingContinue: '次へ',
  onboardingSkip: 'スキップ',
  onboardingInviteLabel: 'メールアドレス',
  onboardingInviteNote: '複数の宛先をカンマで区切る入力例です。招待メールは送信されません。',
  onboardingLinkPreview: '招待リンクの案内を見る',
  onboardingLinkNote: '見本のため招待リンクは発行・コピーされません。実際の招待は正式な登録後に行います。',
  onboardingSkipFinish: 'スキップして会員登録へ',
  onboardingFinish: '見本を終えて会員登録へ',
  onboardingBack: '戻る',
  onboardingProgress: '利用開始のステップ',
  historyAttachmentsAdded: '添付ファイルを追加した',
  historyAttachmentsDeleted: '添付ファイルを削除した',
  attachmentImageMissing: 'ファイルが見つかりません',
  attachmentMissing: '添付ファイルが見つかりません。本文を残したまま、ファイルをもう一度追加してください。',
  attachmentAlreadyAttached:
    'すでに保存された添付ファイルがあります。本文は残っています。内容を確認してから保存し直してください。',

  attachmentLoadMore: 'さらに読む',
  attachmentMoreFailed: '続きの添付ファイルを読み込めませんでした。もう一度試してください。',
  attachmentNone: '添付ファイルはありません。',
  previewAttachmentsUnavailable: 'このプレビューではファイルを添付できません。',
  attachmentListTitle: '添付ファイル',
  attachmentListFailed: '添付ファイルの一覧を読み込めませんでした。',
  attachmentDeleteAction: '削除する',
  attachmentDeleteTitle: '添付ファイルを削除しますか',
  attachmentDeleteWarning:
    '削除したファイルは戻せません。本文に差し込んだ画像は「ファイルが見つかりません」と表示され、リンクからも開けなくなります。',
  attachmentDeleteLabel: '{name} を削除',
  attachmentDownloadAction: 'ダウンロード',
  attachmentDownloadLabel: '{name} をダウンロード',
  attachmentDeleted: '添付ファイルを削除しました。',
  attachmentDeleteFailed: '削除できませんでした。接続と権限を確認して、もう一度試してください。',
  attachmentUploaderUnknown: '退会したメンバー',
  attachmentUploadPlace: 'ファイルを添付する',
  attachmentAddViaBody: 'ファイルの追加は本文の編集から行えます。',
  attachmentChoose: 'ファイルを選ぶ',
  attachmentRemove: '外す',
  attachmentRemovedImage: '{name} を添付から外しました。本文の画像の記法も外しました。',
  attachmentRemovedKeepBody: '{name} を添付から外しました。本文はそのまま残しています。',
  attachmentRemoveLabel: '{name} を添付から外す',
  attachmentDrop: 'ここにファイルをドラッグして添付',
  attachmentDropHint: '1ファイル50 MBまで。複数を選べます。画像は本文に貼り付けても添付できます。',
  attachmentUploading: '上げています {percent}%・{size} MB',
  attachmentReady: '保存すると添付されます・{size} MB',
  attachmentCancel: 'やめる',
  attachmentDismiss: '閉じる',
  attachmentCancelLabel: '{name} のアップロードをやめる',
  attachmentUploadCancelled: '{name} のアップロードをやめました。本文はそのまま残しています。',
  attachmentErrorClosed: '{name} のエラー表示を閉じました。本文はそのまま残しています。',
  attachmentErrorCloseLabel: '{name} のエラー表示を閉じる',
  attachmentTooLarge: '{size} MBです。1ファイルの上限50 MBを超えています。',
  attachmentTooMany: '1回の保存で添付できるのは20件までです。先に保存してから追加してください。',
  attachmentQuotaFile: '容量の上限により添付できません。',
  attachmentQuota:
    '組織の添付容量の上限に達しました。管理者が不要なファイルを消すか、運用者に上限の変更を依頼すると添付できます。',
  attachmentFailed: '上げられませんでした。接続と権限を確認して、もう一度ファイルを選んでください。',
  attachmentCancelled: 'アップロードをやめました。',
  attachmentEmpty: '空のファイルは添付できません（0 MB）。',

  storageTitle: '添付ファイルと Wiki の容量',
  storageLoadFailed: '容量を読み込めませんでした',
  storageRefreshFailed: '容量を更新できませんでした。表示は前に読み込んだ値です。もう一度試してください。',
  storageDescription:
    '組織の添付ファイルと Wiki の最新本文・過去版の合計です。上限に達すると、どの{workspace}でも新しく添付できません。上限の変更は運用者に依頼してください。',
  storageExactBytes: '{bytes} バイト使用中',
  storageUsed: '使用量',
  storageByteSize: '{size} B',
  storageMeterFull: '上限に達しています',
  storageMeterWarning: '上限の80%を超えています',
  storageThresholdNote: '縦の線は80%の位置です。超えると{admin}に通知します。',
  storageWorkspaceClosed: '終了済み',
  storageWorkspaceDeleted: '削除済み',
  storageBreakdown: '内訳',
  storageOrganizationWiki: '組織の Wiki',
  storageRetention:
    '終了・削除した{workspace}の保存分と、削除後30日の保持中の Wiki ページも含みます。Wiki は題と本文を数えます。',
  storageDeletedWorkspaceRetention: '削除済みの{workspace}内の添付ファイルや Wiki は、個別に削除できません。',
  storageWarning:
    '上限の80%を超えています。上げた人か{workspace}の{leader}が不要な添付ファイルを消すか、運用者に上限の引き上げを依頼してください。',
  storageFull:
    '容量の上限に達したため、新しく添付できません。上げた人か{workspace}の{leader}が不要な添付ファイルを消すか、運用者に上限の引き上げを依頼すると添付できます。',

  notificationUnread: '未読',
  notificationLinkCount: '通知（未読 {count} 件）',
  notificationAll: 'すべて',
  notificationUnreadOnly: '未読だけ',
  notificationFilter: '表示',
  notificationEmpty: '通知はまだありません',
  notificationUnreadEmpty: '未読の通知はありません',
  notificationPageRead: '表示中の通知はすべて既読です。続きの通知があります。',
  notificationLoadFailed: '通知を読み込めませんでした。もう一度試してください。',
  notificationRead: '既読にする',
  notificationReadAll: 'すべて既読にする',
  notificationReadAllDone: 'すべての通知を既読にしました。',
  notificationReading: '既読にしています',
  notificationReadFailed: '既読にできませんでした。もう一度試してください。',
  notificationMore: '続きを読む',
  notificationEnd: '通知をすべて表示しました',
  notificationQuotaWarning:
    '組織の添付ファイルと Wiki の合計が上限の80%を超えました（使用量 {used}／上限 {quota}）。不要なファイルを消すか、運用者に上限の変更を依頼してください。',
  notificationUnknown: '通知があります',
  notificationConnectionFailed: '取り込みに失敗しました',
  notificationCredentialExpiring: '取り込みに使う認証情報の有効期限を確認してください',
  notificationCredentialExpiresOn: '取り込みに使う認証情報の有効期限は {date} です',
  notificationPartyAssigned: '討伐隊に割り振られました',
  notificationRewardChanged: 'クリア報酬が変わりました',
  notificationThanked: '感謝が届きました',
  notificationAssigned: '担当に設定されました',
  notificationComment: 'コメントが届きました',
  notificationSourceReopened: '取り込み元で再開しました',
  notificationSourceMissing: '取り込み元で見つかりません',
  notificationIssueUnavailable: '課題を表示できません',
  notificationOpenAdmin: '組織の管理を開く',
  notificationBytes: '{size} バイト',

  slashMenuLabel: 'Markdown を入れる',
  markdownToolbar: '本文の書式',
  slashHeading: '見出し',
  slashTodo: 'チェックリスト',
  slashBullet: '箇条書き',
  slashOrdered: '番号付きの一覧',
  slashQuote: '引用',
  slashCode: 'コード',
  slashStatus: '候補 {count} 件。選んでいる項目: {name}。上下の矢印で選び、Enter で入れます',

  wikiSearch: 'Wiki の題と本文を探す',
  wikiSearchHint: 'この Wiki の中だけを探します。空白で区切って5語・100字まで。すべての語を含むページを探します。',
  wikiSearchRun: '探す',
  wikiSearching: '探しています',
  wikiSearchInvalid: '検索の語は100字・5語までで入れてください。',
  wikiSearchLimit: 'この Wiki は検索できる量の上限を超えています。検索欄を空にして、木からページを開いてください。',
  wikiSearchRateLimited: '検索の回数の上限に達しました。1分ほど待ってから、もう一度探してください。',
  wikiSearchFailed: '検索できませんでした。「探す」を押してもう一度試してください。',
  wikiSearchEmpty: '当たるページはありません。語を変えて探してください。',
  wikiSearchCount: '当たるページ: {count}件（最大50件）',
  wikiSearchResults: 'Wiki の検索結果',
  wikiSearchTitleHit: '題に一致',
  wikiSearchBodyHit: '本文に一致',
  wiki: 'Wiki',
  orgWiki: '{organization}の Wiki',
  orgWikiAccess: 'この組織の全員が、読んで書けます。',
  orgWikiTreeLabel: '組織の Wiki のページ',
  wikiPage: 'ページ',
  wikiPageList: 'ページの一覧',
  wikiRevision: '版',
  wikiChildPage: '子のページ',
  wikiAdd: 'ページを足す',
  wikiAddChild: '子のページを足す',
  wikiUpload: '.md を上げる',
  wikiUploadUnread: '本文を読み取れないため、題と字数は表示できません。',
  wikiUploadTitleInvalid:
    '題を決められません。ファイル名を1〜100字にするか、frontmatterのtitleを直して選び直してください。',
  wikiUploadUncertain: '保存されたか確認できません。同じページを重ねて作らないよう、一覧を読み直して確認してください。',
  wikiUploadRefresh: 'ページの一覧を読み直す',
  wikiUploadNewPages: '送信後に増えたページは{count}件です。',
  wikiUploadAcknowledge: '一覧を確認しました。重複する可能性を了承して再送します。',
  wikiUploadRefreshFailed: 'ページの一覧を読めませんでした。もう一度読み直してください。',
  wikiDownloadMetadataLimit:
    '書き出したfrontmatterは読み取りの上限を超えます。上げ直す前にfrontmatterを短くしてください。',
  wikiUploadParent: '足す場所（親のページ）',
  wikiUploadParentHint: '選んだ親の下へ新しいページを足します。既存のページは上書きしません。',
  wikiUploadDrop: 'ここに .md をドラッグ',
  wikiUploadHint: 'UTF-8の .md を一度に20ファイルまで。フォルダとzipは受け付けません。',
  wikiUploadChoose: 'ファイルを選ぶ',
  wikiUploadTitle: '題: {title}',
  wikiUploadFromTitle: '（frontmatter の title）',
  wikiUploadFromName: '（ファイル名）',
  wikiUploadLength: '{count}字',
  wikiUploadRemove: '外す',
  wikiUploadRemoveLabel: '{name}を外す',
  wikiUploadReading: 'ファイルを読んでいます',
  wikiUploadCount: '{count} / 20 ファイル',
  wikiUploadFix: '足せないファイルを外すと、残りをまとめて足せます。',
  wikiUploadCountError: '20ファイルまで選んでください。選択済みのファイルは残してあります。',
  wikiUploadSubmit: '{count} 件をページとして足す',
  wikiUploadSaving: 'ページを足しています',
  wikiUploadDone: '{count}件のページを足しました。',
  wikiUploadExtension: '.md ではないため、足せません。',
  wikiUploadFileName: 'ファイル名は使えない文字を含めず、255字までにしてください。',
  wikiUploadTooLong: '本文はfrontmatterを含めて10万字までです。',
  wikiUploadUtf8: 'UTF-8のファイルを選んでください。',
  wikiUploadRead: 'ファイルを読めませんでした。外して選び直してください。',
  wikiUploadQuota: '組織の容量の上限に達したため、ページを足せません。管理者に相談してください。',
  wikiUploadRate: '取り込む件数の上限に達しました。しばらく待ってから、もう一度試してください。',
  wikiUploadGone: '足す先が見つからないか、利用できなくなりました。親を選び直すか、Wikiを読み直してください。',
  wikiUploadInvalid: '取り込めないファイルがあります。ファイルの内容を確かめ、外して選び直してください。',
  wikiUploadFailed: 'ページを足せませんでした。選んだファイルは残してあります。',
  wikiDownload: '.md で落とす',
  wikiDownloadAddedTitle: '題をfrontmatterに補って書き出しました。',
  wikiDownloadRaw: 'frontmatterを読めないため、題を足さず本文のまま書き出しました。',
  wikiDownloadTooLong: '書き出した本文は10万字を超えます。上げ直す前に本文を短くしてください。',
  wikiEdit: '編集する',
  wikiSave: '保存する',
  wikiSaving: '保存しています',
  wikiDelete: '消す',
  wikiDeleteTitle: 'ページを消す',
  wikiDeleteText: '「{title}」を消します。消したページは画面から消え、この版では戻せません。',
  wikiDeleteChildren: '子のページ{count}件は「{parent}」の末尾へ上がります。',
  wikiDeleting: 'ページを消しています',
  wikiDeleted: '「{title}」を消しました。',
  wikiDeleteForbidden: 'このページを消す権限がありません。Wikiを読み直してください。',
  wikiDeleteGone: 'ページが見つかりません。すでに消された可能性があります。Wikiを読み直してください。',
  wikiDeleteConflict: 'ページの状態が変わったため消せませんでした。Wikiを読み直してください。',
  wikiDeleteFailed: 'ページを消せませんでした。Wikiを読み直して、もう一度試してください。',
  wikiReload: 'Wikiを読み直す',
  wikiReloading: 'Wikiを読み直しています',
  wikiReloadFailed: 'Wikiを読み直せませんでした。「Wikiを読み直す」で、もう一度試してください。',
  wikiDeleteRefreshFailed: 'ページは消しましたが、画面を読み直せませんでした。Wikiを読み直してください。',
  wikiAccess: 'このワークスペースのメンバー全員が、読んで書けます。',
  wikiClosed: '終了したワークスペースの Wiki は読むだけです。',
  wikiTreeLabel: 'ワークスペースの Wiki のページ',
  wikiTreeEmpty: 'まだありません',
  wikiExpand: '{title}を開く',
  wikiCollapse: '{title}を閉じる',
  wikiCrumbs: 'ページの道筋',
  wikiTop: '最上段のページ',
  wikiEmpty: 'ページはまだありません',
  wikiEmptyText: 'ページを足して、チームの手順や決まりを残せます。',
  wikiNotFound: 'ページが見つかりません',
  wikiTitle: '題',
  wikiBody: '本文',
  wikiBodyHint: 'Markdown で書けます。本文は10万字までです。',
  wikiFilesNotAllowed: 'Wiki にはファイルを上げられません。',
  wikiTitleFromBody: '題は本文の title から取っています。変えるときは本文を直します。',
  wikiTitleInvalid: '題は使えない文字を含めず、1〜100字で入れてください。',
  wikiBodyInvalid: '本文は10万字までです。使えない文字が含まれていないかも確かめてください。',
  wikiVersionHint: '第{version}版を編集しています。他の人が先に保存すると、上書きせずにお知らせします。',
  wikiConflict: '他の人が先に保存したため、保存できませんでした。書いていた題と本文は、この画面に残してあります。',
  wikiReadLatest: '今の版を読み直す',
  wikiCompare: '今の版を見る（第{version}版）',
  wikiReadFailed: '今の版を読めませんでした。もう一度試してください。',
  wikiSaved: '保存しました',
  wikiUnchanged: '内容は変わっていません。版は足していません。',
  wikiRateLimited: '保存する回数の上限に達しました。しばらく待ってから、もう一度保存してください。',
  wikiQuota: '組織の容量の上限に達したため保存できません。管理者に相談してください。入力は残してあります。',
  wikiGone: 'ページが見つからないため保存できません。入力は残してあります。',
  wikiSaveFailed: '保存できませんでした。入力は残してあります。もう一度試してください。',
  wikiReorder: '並べ替える',
  wikiMoved: '「{title}」を移しました。',
  wikiMoveCycle: '自分自身や子孫のページの下へは移せません。',
  wikiMoveDepth: '子のページを含めて10段を超えるため、移せません。',
  wikiMoveFailed: 'ページを移せませんでした。木を読み直して、もう一度試してください。',
  wikiMoveRoot: '最上段',
  wikiMoveUnchanged: '親は変わっていません。',
  wikiMoveUnavailable: '（10段を超えるため選べません）',
  wikiMoveUnavailableCount: '深さのため選べない親は{count}件です。',
  wikiMoveHint:
    '子のページも一緒に、同じ Wiki の移す先の末尾へ移します。自分や子孫の下、子を含めて10段を超える場所には移せません。組織とワークスペースの Wiki の間では移せません。',
  wikiDrag: 'ドラッグして移す: {title}',
  wikiDragHint: '上端・下端で並べ替え、中央で子へ移します。ボタンでも移せます。',
  wikiDropChild: '「{title}」の子へ移します',
  wikiDropBefore: '「{title}」の前へ移します',
  wikiDropAfter: '「{title}」の後へ移します',
  wikiDepth: 'ページは10段までです。これ以上深い場所には作れません。',
  wikiFrontmatterInvalid: 'frontmatter を読めません。本文として表示しています。',
  wikiProperties: 'ページの frontmatter（題を除く）',
  wikiPropertyKey: 'キー',
  wikiPropertyValue: '値',
  wikiPropertyEmpty: '（空）',
  wikiDiscardTitle: '書きかけを捨てますか',
  wikiDiscard: '捨てて移る',
  wikiKeepWriting: '続けて書く',
  wikiDiscardText: '保存していない題と本文は失われます。',
  wikiPreview: 'プレビュー',
  wikiHistory: '版の一覧',
  wikiActions: '操作',
  wikiOpenRevision: '開く',
  wikiOpenRevisionLabel: '開く（第{version}版）',
  wikiViewPast: 'この版を見る',
  wikiBackToHistory: '版の一覧へ',
  wikiRestoreConfirm: '戻す',
  wikiHistoryRestoreHint:
    '前の版を開いて「この版に戻す」を押すと、新しい版として保存され、今の版も一覧に残ります。版の差分は表示しません。',
  wikiRestoreUnchanged: '今の版と同じ内容です。版は足していません。',
  wikiHistoryChanged: '他の人がページを更新しました。ページへ戻って今の版を確かめてください。',
  wikiHistoryGone: 'ページが見つからないため戻せませんでした。ページへ戻って確かめてください。',
  wikiRestoreQuota: '組織の容量の上限に達したため戻せません。管理者に相談してください。',
  wikiHistoryHint: '新しい100版まで残ります。前の版を開くと、その題と本文で新しい版として保存できます。',
  wikiBackToPage: 'ページへ戻る',
  wikiViewRevision: 'この版を見る（第{version}版）',
  wikiCurrentRevision: '今の版',
  wikiRevisionNumber: '第{version}版',
  wikiSavedBy: '保存した人',
  wikiSavedAt: '保存した日時',
  wikiHistoryFailed: '版の一覧を読めませんでした。もう一度試してください。',
  wikiRevisionFailed: 'この版を読めませんでした。版の一覧を読み直してください。',
  wikiHistoryLoading: '版を読んでいます',
  wikiRestore: 'この版に戻す',
  wikiRestoreTitle: 'この版に戻しますか',
  wikiRestoreText: '第{version}版の題と本文で保存します。第{next}版として足されます。',
  wikiRestoreConflict: '他の人が先に保存したため、戻せませんでした。ページへ戻り、今の版を確かめてください。',
  wikiRestored: '第{version}版として保存しました',
  wikiViewingPast: '第{version}版を見ています。',
  wikiViewingRevision: '第{version}版を見ています。今の版は第{current}版です。',
  wikiHistoryRetry: '版の一覧を読み直す',
  wikiRestoreFailed: '戻せませんでした。もう一度試してください。',

  // ---- 見本（design/kit.js の DICT）と同じキー ----
  workspace: 'ワークスペース',
  inbox: '受信箱',
  backlog: 'バックログ',
  // ボードの画面の名前（メニュー、見出し、タブの題）。スクラムの言葉の「スプリント」は sprint のまま使う（#1497）
  board: 'ボード',
  sprint: 'スプリント',
  plan: '計画',
  epic: 'エピック',
  story: 'ストーリー',
  bug: 'バグ',
  issueTask: 'タスク',
  issue: '課題',
  issueType: '課題の種類',
  issueTypeUnder: '「{title}」に足す課題の種類',
  taskTemplate: 'テンプレート',
  taskTemplateDescription: '繰り返し使うストーリーとサブタスクの並びを用意します。',
  taskTemplateEmpty: 'テンプレートがまだありません。',
  taskTemplateAskLeader: 'ワークスペースのリーダーにテンプレートの作成を依頼してください。',
  taskTemplateManage: 'テンプレートの設定を開く',
  taskTemplateChooseTask: '作るサブタスクを1件以上選んでください。',
  taskTemplateChooseDestination: '追加先を選んでください。',
  taskTemplateEnterTarget: '対象を入力してください。',
  taskTemplateEnterStart: '開始日を入力してください。',
  taskTemplateTitleLimit: '差し込み後の題を200字以内にしてください。',
  taskTemplateDueLimit: '期日が暦の範囲を超えています。',
  taskTemplateOmitted: '削除された決まった欄、区分、リポジトリの値は使わずに作ります。',
  taskTemplateChanged: '担当に選べるメンバーが変わりました。まだ作成されていません。最新の内容を確認してください。',
  taskTemplateItemLimit: '1つのテンプレートに登録できるサブタスクは50件までです。',
  task: 'サブタスク',
  archive: 'アーカイブ',
  connection: '接続',
  sprintGoal: 'スプリントゴール',
  detail: '詳細',
  // ワークスペースに作るサブタスクの決まった欄の既定名（scripts/workspace.test.ts で照合）。
  ac: '受け入れ基準',
  storyAcceptance: '受け入れ条件',
  due: '期日',
  start: '開始日',
  points: 'ポイント',
  assignee: '担当',
  category: '区分',
  capacity: '作業量と基準',
  over: '超過',
  done: '完了',
  column: '列',
  doneToday: '今日の完了',
  complete: '完了にする',
  requester: '作成者',
  clear: 'エピックを完了にする',
  create: '起票',
  leader: 'リーダー',
  member: 'メンバー',
  dod: '完成の定義',
  organization: '組織',
  admin: '管理者',
  assistant: 'アシスタント',

  // ---- 本番の画面の文言 ----
  delegatee: '依頼先',
  ganttTab: 'ガント',
  ganttTitle: 'ガントチャート',
  myGanttTitle: '自分のガント',
  myGanttEmpty: '自分が担当する{task}はありません',
  myGanttEmptyText: '所属する{workspace}で自分が担当する{task}がここに表示されます。',
  myGanttUndatedHint: '両端の日付がない行にはバーを表示しません',
  ganttPeriod: '表示する期間',
  ganttPrevious: '前の週へ',
  ganttNext: '次の週へ',
  ganttPreviousMonth: '前の月へ',
  ganttNextMonth: '次の月へ',
  ganttScale: '時間軸の目盛り',
  ganttScaleDay: '日',
  ganttScaleWeek: '週',
  ganttScaleMonth: '月',
  ganttCalendarDetails: '休日と{sprint}の詳細',
  ganttHoliday: '休日',
  ganttWeekend: '土・日',
  ganttSprintPlanned: '予定',
  ganttSprintClosed: '終了',
  ganttSprintDetails: '{status} {name} {period}',
  ganttToday: '今日',
  ganttRowTitle: '題',
  ganttState: '状態',
  ganttOpen: '未完了',
  ganttExpand: '{title}の配下を開く',
  ganttCollapse: '{title}の配下を閉じる',
  ganttAxis: '期間の時間軸（横に送れます）',
  ganttMonth: '{year}年{month}月',
  ganttShortDate: '{month}/{day}',
  ganttRange: '{start}から{end}',
  ganttBarRange: '{start}〜{end}',
  ganttStartMark: '{date}から',
  ganttEndMark: '{date}まで',
  ganttStartsOn: '開始日 {date}',
  ganttEndsOn: '終了日 {date}',
  ganttFromSprint: '{date}（{sprint}から補完）',
  ganttFromChildren: '{date}（配下から補完）',
  ganttKindAndPeriod: '{kind}、{period}',
  ganttNoPeriod: 'この期間に表示する日付はありません',
  ganttUndated: '日付なし {count} 件',
  ganttUndatedHint: '開始日と期日を補えない行は、バーに出ません',
  ganttHideDone: '{done}を隠す',
  ganttFilteredUndated: '日付なし {count} 件（絞り込み後）',
  ganttFilterUnavailable: 'この期間に該当なし（{number}）',
  ganttFilterShown: '{total} 行中 {shown} 行を表示',
  ganttGroupClear: 'まとめを外す',
  ganttGroupEmpty: 'この期間にまとめて表示する{task}はありません',
  ganttFilterEmpty: '表示条件に合う行はありません',
  ganttEmpty: 'この期間に表示する行はありません',
  ganttMoveParentDone: '{done}した{story}の下へは移せません。',
  ganttMoveEpicDone: '{done}した{epic}の配下からも配下へも、{story}を移せません。',
  ganttMoved: '「{title}」を移しました',
  ganttUndatedLimit:
    '新しい {limit} 件とその親のうち、日付のない行を一覧に表示します。ほかの行は{backlog}で確認できます。',
  ganttAddAbove: '上に追加',
  ganttAddBelow: '下に追加',
  ganttAddAboveRow: '{title}の上に追加',
  ganttInsert: '行の間に課題を追加',
  ganttRootCreate: '末尾に課題を追加',
  ganttRootCreateButton: '末尾に課題を作成',
  ganttInsertPlaceholder: '題を入力',
  ganttCreate: '作成',
  ganttInsertChanged: '行の並びが変わったため作成できませんでした。位置を確認してから、もう一度作成してください。',
  ganttInsertPositionGone: '作成する位置がなくなりました。題を控えて、別の位置で作成欄を開き直してください。',
  ganttInsertOutsideWindow: '作成しました。作った行は表示期間の外にあります。',
  ganttCreateReloadFailed: '作成しました。ガントチャートを読み直すと、作った行が表示されます。',
  ganttRefreshFailed: 'ガントチャートを読み直せませんでした。前に読み込んだ内容を表示しています。',
  ganttFilledKey: '破線の端は補った日付',
  ganttPointKey: '菱形は片方だけの日付',
  ganttDragFilledHint:
    'バーをドラッグで移動し、両端を引いて日付を変えられます。補った端や取り込み元の期日を動かすと自分の日付になります。',
  ganttDragReversed: '両日を動かすには、先に端を引いて日付の順序を直してください。',
  ganttDragStart: '開始日を変える',
  ganttDragEnd: '期日を変える',
  ganttDragDates: '開始日 {start} ／ 期日 {end}',
  ganttDatesSaving: '日付を保存しています',
  ganttDatesSaved: '「{title}」の日付を変更しました',
  ganttDatesUndo: '「{title}」の日付の変更を取り消す',
  ganttDatesUndone: '日付の変更を取り消しました',
  ganttDatesConflict: '日付を変えられませんでした。ほかの画面で変更されたため、最新の日付を表示します。',
  ganttDatesSaveFailed: '日付を変更できませんでした。',
  ganttDatesUndoConflict: 'ほかの画面で変更されたため、日付の変更を取り消せませんでした。',
  ganttDatesUndoFailed: '日付の変更を取り消せませんでした。',
  // 枠の共通の文言
  appName: 'Banmen',
  brandName: 'Banmen',
  pageTitle: '{page} - {app}',
  menu: 'メニュー',
  mobileTabs: 'よく使う画面',
  mobileMenu: 'すべてのメニュー',
  menuCollapse: 'メニューを閉じる',
  menuExpand: 'メニューを開く',
  // 左のメニューの右の境目（ドラッグと矢印キーで幅を変え、ダブルクリックと Enter で閉じる。#1513）
  navResize: 'メニューの幅',
  navResizeTip: 'ダブルクリックで閉じる',
  breadcrumb: 'パンくず',
  // ワークスペースの画面の上のタブ（WorkspaceTabs）の nav の読み上げの名前
  workspaceTabs: '{workspace}の画面',
  // 幅が足りずに入りきらないタブをまとめるボタン（「その他 3」）と、開く一覧の読み上げの名前。
  // 今の画面がまとめた中にあるときは、ボタンの名前でも伝える
  workspaceTabsMore: 'その他',
  workspaceTabsMoreCurrent: '{more} {count}（開いている画面を含む）',
  workspaceTabsMoreList: '{workspace}のその他の画面',
  mobilePageToolsLabel: '画面上部の操作',
  navSearchLabel: '画面とサブタスクを探す',
  navSearchPlaceholder: '画面やサブタスクを探す',
  navSearchBacklog: '{backlog}で「{query}」を探す',
  navSearchEmpty: '候補がありません',
  navSearchCount: '{count}件の候補',
  close: '閉じる',
  countUnit: '件',
  unassigned: '担当なし',
  leftMember: '（離脱済み）',
  loadFailedTitle: '読み込めませんでした',
  loadFailedText: 'しばらくしてから、もう一度試してください。',
  retry: 'もう一度試す',
  reloadPage: '画面を読み直す',
  retrying: '読み込んでいます',
  // 読み直しに失敗したときの、もう一度試すボタンの横の知らせ
  retryFailed: 'まだ読み込めませんでした',
  loading: '読み込んでいます',
  invitationCountLoading: '招待の件数を読み込んでいます',
  invitationCountFailed: '招待の件数を読み込めませんでした。',
  // 全画面の右下に出す、読み込んだ画面の版（本番は Release のタグ vX.Y.Z）の前に、読み上げにだけ添える名前
  appVersionLabel: '版',
  appVersionMismatch: '画面とサービスの版が異なります。画面を読み直してください。',
  appVersionReloadTitle: '画面を読み直しますか？',
  appVersionReloadWarning: '読み直すと、保存していない入力は失われます。',
  // ログインした画面の右下のフィードバックの入口（FeedbackLauncher.svelte）。送った文は公開の Issue に載る
  feedbackOpen: 'フィードバックを送る',
  feedbackTitle: 'フィードバックを送る',
  feedbackField: '気づいたこと、困ったこと、不具合',
  feedbackHint: '{max}字まで。返事はしません。',
  feedbackPublic:
    '送った文は、公開の GitHub（banmen-dev/app）の Issue に載り、だれでも読めます。組織の名前、人の名前、秘密にしたいことは書かないでください。',
  feedbackPrivacy: '預かるものと消す時期',
  feedbackSend: '送る',
  feedbackSending: '送っています…',
  feedbackSent: 'フィードバックを送りました。ありがとうございます。',
  feedbackEmpty: '送る文を入れてください。',
  feedbackTooLong: '{max}字以内にしてください。',
  feedbackInvalid: '送れない文字が含まれています。文を見直してから、もう一度送ってください。',
  feedbackSecret: 'トークンや秘密鍵のような文字列が含まれています。消してから送ってください。',
  feedbackRateLimited: '送る回数の上限に達しました。しばらく待ってから、もう一度送ってください。',
  // 503 と通信の失敗は、Issue が立った後に失敗したこともある。送り直すと同じ文が2件載りうることを添える
  feedbackUnavailable:
    '今はフィードバックを受け付けられませんでした。時間をおいて送り直してください。送った文がすでに載っていて、送り直すと同じ文が2件になることがあります。',
  feedbackFailed:
    '送れたか確かめられませんでした。通信を確かめてから送り直してください。送った文がすでに載っていて、送り直すと同じ文が2件になることがあります。',
  // 応答が来ないまま時間が過ぎ、送り直せるようにしたときの欄の下の知らせ
  feedbackStalled:
    '応答がありません。送り直せますが、前に送った文がすでに載っていて、同じ文が2件になることがあります。',
  // 画像を付ける欄（FeedbackLauncher.svelte）。画像は運用者だけが見る。count と size は上限の数（FEEDBACK_IMAGE_MAX_COUNT、FEEDBACK_IMAGE_MAX_BYTES）
  feedbackImageField: '画像（なくても送れます）',
  feedbackImageDrop: 'ここに画像をドラッグするか、貼り付けて付ける',
  feedbackImageDropOver: '離すと画像を付けます',
  feedbackImageHint: 'PNG、JPEG、WebP の静止画を{count}枚まで、1枚 {size} MiB まで。画像は運用者だけが見ます。',
  feedbackImageChoose: '画像を選ぶ',
  feedbackImageFull: '画像は{count}枚まで付いています',
  feedbackImageFullHint: '別の画像を付けるには、付けた画像を外してください。',
  feedbackImageListLabel: '付けた画像',
  feedbackImageRemove: '外す',
  feedbackImageRemoveLabel: '{name} を外す',
  feedbackImageAdded: '画像を付けました: {name}',
  feedbackImageRemoved: '画像を外しました: {name}',
  feedbackImageBusy: '送っている間は、画像を付けたり外したりできません。',
  feedbackImageRejected: '{name} は付けられませんでした。{reason}',
  feedbackImageTooMany: '付けられる画像は{count}枚までです。',
  feedbackImageTooLarge: '1枚 {size} MiB まで、一辺 {side} 画素までの画像だけ付けられます。',
  feedbackImageUnsupported: 'PNG、JPEG、WebP の静止画だけ付けられます。',
  // ダイアログを閉じた後に送れなかったときのトースト。reason は上の失敗の文
  feedbackFailedClosed: '{reason}\n書いた文は残っています。「フィードバックを送る」から開き直すと続けられます。',

  // メニューの項目と見出し。ワークスペースの外の画面は organization
  pageToday: 'ホーム',
  pageNotifications: '通知',
  pageMe: 'マイプロフィール',
  pageOrgAdmin: '組織の管理',
  pageRecords: '完了の記録',
  pageMembers: 'メンバー',
  pageSettings: '設定',
  pageHistory: '変更の履歴',
  groupManage: '管理',

  // 完了の記録
  recordsPageName: '{name}の{records}',
  recordsMonth: '月',
  recordsMonthInvalid: '月は YYYY-MM の形で入力してください。例 2026-10',
  recordsMonthKind: '月の数え方',
  recordsCompletedMonth: '完了した月',
  recordsBillingMonth: '計上月',
  recordsAllCategories: '{category}：すべて',
  recordsDeletedCategory: '{name}（削除済み）',
  recordsCompletedAt: '完了日時',
  recordsItem: '{story}・{task}',
  recordsCompletedBy: '完了にした人',
  recordsCount: '件数',
  recordsTotal: '合計',
  recordsCategoryTotals: '{category}ごとの集計',
  recordsEmpty: 'この条件の完了の記録はありません',
  recordsPageEmpty: 'このページに記録はありません',
  recordsNoValue: '—',
  recordsNote: '記録には、完了にした人と、完了した時点の{assignee}、{points}、{sprint}、{category}が残ります。',
  recordsClearFilters: '絞り込みを外す',
  recordsPageRange: '{total} 件中 {first}〜{last} 件',
  recordsPreviousPage: '前のページ',
  recordsNextPage: '次のページ',

  // 今日やること
  // 組織のホームの、自分のタスクの面の見出し。画面の見出し（pageToday の「ホーム」）とは別の言葉にし、題と面の見出しを重ねない
  paneToday: '今日やること',
  paneMyToday: '全組織の今日やること',
  myTodayLoadFailed: '今日やることを読み込めませんでした',
  myTodayOmitted: 'ほか {count} 組織は読み込んでいません',
  myTodayFailedOrganization: '今日やることを読めませんでした',
  myTodayShownEmpty: '読み込んだ組織には今日やることがありません。',
  myTodayEmpty: '今日やることはまだありません。各組織のバックログから探せます。',
  sectionToday: '今日やると決めたもの',
  sectionTodayHint: '印を付けた日が過ぎても、完了にするか印を外すまで残ります',
  // 今日やると決めたものが空のとき。ワークスペースに所属していれば、自分の担当を探せる{backlog}を案内する
  todayEmptyTitle: '今日やる{task}はまだありません',
  todayEmptyText: '自分が{assignee}の{task}は、{backlog}から探せます。',
  todayEmptyAction: '{backlog}を開く',
  todayEmptyNoWorkspaceText: '{workspace}に所属すると、自分が{assignee}する{task}がここに並びます。',
  // 組織のホームのワークスペースの面（見出しは辞書の {workspace}）。行を押すとそのワークスペースの{backlog}へ移る。見本は design/kit.js の DICT
  workspacePaneHint: '押すと{backlog}を開きます',
  // 組織のホームのニュースの面の見出し。ニュースの日付、題、本文は src/lib/news.ts に書いたまま出す（辞書を通さない）
  paneNews: '{app} のニュース',
  // 組織のホームの最近の更新の面（右の列）。1件の文は、した人（{actor}。分からないときは historyActorSystem）と内容の種類で決まる。
  // 押すと対象（{task}、{story}、{epic}）の詳細を開く。見本は design/kit.js の DICT
  paneActivity: '最近の更新',
  activityEmptyTitle: 'まだ更新はありません',
  activityEmptyText: '{task}・{story}・{epic}の変更とコメントが、ここに新しい順に並びます。',
  // 所属する閉じていないワークスペースが無いとき。案内はワークスペースの面に出すので、ここは線画の無い短い1行にして案内を重ねない
  activityEmptyNoWorkspaceText: '{workspace}に所属すると、{task}、{story}、{epic}の更新がここに並びます。',
  activityCreated: '{actor}が作成した',
  activityIssueTypeChanged: '{actor}が{from}を{to}に変えた',
  activityUpdated: '{actor}が{fields}を変更した',
  activityChanged: '{actor}が変更した',
  activityCompleted: '{actor}が{done}にした',
  activityReopened: '{actor}が{done}を戻した',
  activityCommented: '{actor}がコメントした',
  activityMore: 'さらに読む',
  activityLoadFailed: '最近の更新を読み込めませんでした。',
  activityMoreFailed: '続きを読み込めませんでした。もう一度試してください。',
  // 全組織のダッシュボード（/）の最近の更新。読む組織の上限を超えた数と、読めなかった組織の行
  activityOmitted: 'ほか {count} 組織は読み込んでいません',
  activityFailedOrganization: '最近の更新を読めませんでした',
  // 読まなかった組織があり、読んだ組織には更新が無いとき（全組織の更新が無いとは言い切らない）
  activityShownEmpty: '読み込んだ組織には更新がありません。',
  sectionOpen: '開くと一覧を表示',
  // 依頼先（自分用の組織）の付いた、自分が担当の未完了のタスク。人に振ったものを期日の早い順に確かめる
  sectionDelegated: '依頼中',
  sectionDelegatedHint: '{delegatee}を外すか{done}にするまで残ります',
  delegatedTo: '{delegatee}: {name}',
  overdue: '期日切れ',
  weekDue: '今週が期日',
  dueIsToday: '期日は今日',
  carryDays: '{days}日前に印を付けた',
  // 今日やるの印（太陽のボタン。task-today-mark）。押された状態で付いていることを示し、読み上げの名前は題を添える
  todayMark: '今日やる',
  drawerParent: '親',
  taskParentNone: 'なし',
  todayMarkBacklogOnly: '{inbox}と{archive}では今日やるの印を付け外しできません',
  todayMarkOwnOnly: '自分が担当する{task}だけ今日やるの印を付け外しできます',
  todayMarkCompleted: '{done}した{task}の今日やるの印は付け外しできません',
  todayMarkLabel: '{mark}: {title}',
  todayMarked: '今日やると決めました',
  todayUnmarked: '今日やるの印を外しました',
  // 断られた理由（taskTodayMarkConflictReasons）。読み直すと、行は今の区分に移る
  todayMarkNotAssignee: '{assignee}が替わったため、今日やるの印を付け外しできませんでした。一覧を読み直します',
  todayMarkDone: 'この{task}は{done}になっているため、印を付け外しできません。一覧を読み直します',
  todayMarkFailed: '今日やるの印を変えられませんでした。もう一度試してください。',
  todayMarkRefreshFailed:
    '今日やるの印は保存しましたが、最新の詳細を読み込めませんでした。もう一度読み込んでください。',
  sprintInProgress: '進行中のスプリント',

  // 今日やることの空の状態（管理者）。{workspace} と {member} は、辞書の言葉を画面が渡す。
  // 組織にワークスペースが1つも無いときは、最初のワークスペースを作る案内。作る画面の行き先は、その画面を作る Issue で決める
  firstWorkspaceTitle: 'まだ{workspace}がありません',
  firstWorkspaceText: '最初の{workspace}を作ります。最初の{leader}を1人決めて作ります。',
  // ワークスペースはあるが、自分の所属が0件のとき
  noMembershipTitle: 'どの{workspace}にも所属していません',
  noMembershipText: '{workspace}に加わると、ここから使えます。',

  // 今日やることの先頭の「最初にやること」。見本は design/kit.js の FIRST_STEPS と FIRST_HINT
  firstStepsTitle: '最初にやること',
  firstStepsProgress: '{done} / {total} 済み',
  firstStepOptional: '任意',
  firstStepDone: '済み',
  firstStepJoinedTitle: '{workspace}「{name}」に入る',
  firstStepJoinedNote: 'この{workspace}の{backlog}と{sprint}を使えます。',
  firstStepPrepareTaskTitle: '自分の{task}を用意する',
  firstStepPrepareTaskNote: '{backlog}の空の行に題を入れて作ります。',
  firstStepBecameLeaderTitle: '{workspace}「{name}」の{leader}になる',
  firstStepBecameLeaderNote: '{member}の招待と、{backlog}の準備を進められます。',
  firstStepInviteTitle: '{member}を招待する',
  firstStepInviteNote:
    'GitHub のユーザー名か Google のメールアドレスで招待し、{organization}の URL（Google なら招待の URL）を本人に伝えます。Banmen は招待をメールで送りません。',
  firstStepFirstTaskTitle: '{backlog}に最初の{task}を入れる',
  firstStepFirstTaskNote: '空の行に題を入れて作ります。{member}が入る前に並べておくと、何から始めるかが伝わります。',
  firstStepSprintTitle: '最初の{sprint}を作って始める',
  firstStepSprintNote:
    '{plan}の画面で期間を決め、{backlog}から{task}を入れて始めます。{sprint}を回さないなら要りません。',
  firstStepSprintAction: '{plan}を開く',
  firstStepBecameAdminTitle: '{organization}「{name}」の{admin}になる',
  firstStepBecameAdminNote: '運用者が{organization}を作り、あなたを指名しました。',
  firstStepCreateWorkspaceTitle: '最初の{workspace}を作る',
  firstStepCreateWorkspaceNote:
    'チームや用途ごとに作ります。作るときに最初の{leader}を選びます。自分でもかまいません。',
  firstStepAdminInviteNote:
    '招待は{workspace}の中で{leader}が行います。自分を{leader}にしたら、作った{workspace}の{member}の画面から招待します。',
  firstStepHolidayTitle: '{organization}の休日を登録する',
  firstStepHolidayNote: '祝日などを貼り付けて、まとめて登録します。{capacity}の稼働日から除きます。',
  firstStepHolidayAction: '{page}を開く',
  // 画面は出さない。マイプロフィールに1日の基準と稼働する曜日の欄が入る（#66）とき、FirstSteps の一言に戻す
  firstHintMember: '1日の時間は8時間、稼働する曜日は月〜金として{capacity}を数えます。違うときは{setting}で変えます。',
  firstHintLeader: '{column}、{detail}の決まった欄は、作ったときの既定のままです。変えるときは{setting}で変えます。',

  // 組織の管理の画面（管理者）。{workspace} と {leader} は、辞書の言葉を画面が渡す
  adminEyebrow: '{admin}だけが見られます',
  adminWorkspacesDesc: '作った{workspace}の一覧です。終了した{workspace}も含みます。{member}の数は{leader}を含みます。',
  workspaceListLabel: '{workspace}の一覧',
  workspaceEmptyText: 'チームや用途ごとに作ります。{member}の招待は、作った{workspace}の{leader}が行います。',
  workspaceOpenLabel: '進行中の{workspace}',
  workspaceMemberCountHeader: '{member}数',
  workspaceLeaderCountHeader: '{leader}数',
  fieldName: '名前',
  createdOn: '作った日',
  workspaceClosedChip: '終了 {date}',
  workspaceNoLeaderChip: '{leader}がいない',

  // ワークスペースを作るダイアログ
  workspaceCreateAction: '{workspace}を作る',
  workspaceNamePlaceholder: '例: 保守チーム',
  workspaceNameRequired: '名前を入れてください',
  workspaceNameTooLong: '名前は {max} 字までです',
  workspaceLeaderLabel: '最初の{leader}',
  workspaceLeaderHint: '自分でもかまいません。あとから{leader}を足せます。',
  workspaceLeaderLoadFailed: '選べる人を読み込めませんでした',
  workspaceNameInvalidCharacter: '名前に使えない文字（制御文字、ゼロ幅のスペースなど）が含まれています',
  workspaceNoCandidates: '最初の{leader}に指せる人がいません',
  workspaceTimezoneRejected:
    'このブラウザのタイムゾーン（{timezone}）では作れません。ブラウザの設定を確かめてください。',
  workspaceDefaultsNote:
    '{column}は「{columns}」、決まった欄は「{field}」、換算は 1 {points} = {hours} 時間、週の始まりは月曜、タイムゾーンは {timezone}（このブラウザの設定）で作ります。あとから設定で変えられます。',
  cancel: 'やめる',
  workspaceSubmit: '作る',
  workspaceSubmitting: '作っています',
  workspaceCreated: '{workspace}を作りました',
  workspaceCreateAnother: '続けて作る',
  workspaceOpen: '開く',
  workspaceCreateFailed: '作れませんでした。もう一度試してください。',
  workspaceLeaderRejected: '選んだ人は、いま最初の{leader}に指せません。選び直してください。',
  // 自分用の組織の{workspace}の個数の上限（409 の workspace_limit_reached）。作成のダイアログと再開の断りに出す（行き先の案内はそれぞれ別の文）。
  // {limit} は上限、{used} は利用中の個数。終了すると枠が空く。
  // 数が読めない応答（details が無いか不正）は数を含まない文言にする。
  // 自分用の組織は、組織を選ぶ画面と運用者の一覧のほかでは「組織」と見せないので、{organization} を入れない（#732）。作成時に別画面から移る場合は実際の画面名 {adminPage} で案内する
  workspaceLimitReached: '自分用の{workspace}は、利用中のものを{limit}個まで使えます（今{used}個）。{guidance}',
  workspaceLimitReachedUnknown: '自分用の{workspace}は、利用中の個数が上限に達しています。{guidance}',

  workspaceLimitCreateHere: 'このダイアログを閉じて、この画面の一覧で今ある{workspace}を終了して枠を空けてください。',
  workspaceLimitCreateElsewhere:
    'このダイアログを閉じて、アカウントのメニューの「{adminPage}」で今ある{workspace}を終了して枠を空けてください。',
  workspaceReopenWorkspaceLimit:
    '「{name}」は再開できません。自分用の{workspace}は、利用中のものを{limit}個まで使えます（今{used}個）。{guidance}',
  workspaceReopenWorkspaceLimitUnknown:
    '「{name}」は再開できません。自分用の{workspace}は、利用中の個数が上限に達しています。{guidance}',
  workspaceReopenFindSpaceHere: 'この一覧で今ある{workspace}を終了して枠を空けてください。',
  workspaceReopenFindSpaceElsewhere:
    'アカウントのメニューの「{adminPage}」で今ある{workspace}を終了して枠を空けてください。',

  // ワークスペースの枠と画面。見つからない画面は、組織の枠の中に出す
  notMemberAdminChip: '所属せず{admin}として開いています',
  workspaceNotFoundTitle: '{workspace}が見つかりません',
  workspaceNotFoundText: 'URL が違うか、入れない{workspace}です。',
  pageNotFoundTitle: '画面が見つかりません',
  pageNotFoundText: 'URL が違うか、開けない画面です。',
  backToToday: 'ホームへ',

  // バックログ（ワークスペースの画面）。{backlog} {task} {create} {done} {points} は、辞書の言葉を画面が渡す
  backlogTasksLabel: '{backlog}の{task}',
  backlogEmptyTitle: 'まだ{task}がありません',
  backlogEmptyText: '{task}を優先する順に並べる場所です。下の空の行に題を入れて、最初の{task}を作ります。',
  backlogEmptyClosedText: '終了した{workspace}には、{task}を作れません。',
  // 完了の折りたたみを開いた状態の文言。閉じた状態の文言は、親のないタスクが backlogFolded、ストーリーの配下が storyFolded
  completedCollapse: '{done} {count} 件を閉じる',
  completedRootCollapse: '親のない{done} {count} 件を閉じる',
  // ストーリーの配下の開閉のボタンの読み上げの名前。見える文言（{label}）を含め、どのストーリーのものかを添える
  completedToggleLabel: '{label}（{title}）',
  // 開いた一覧（role="group"）の名前
  completedRootListLabel: '親のない{done}した{task}',
  completedListLabel: '{title}の{done}した{task}',
  completedMore: 'さらに見る',
  // 完了した行の日付の前に付ける語。日付そのもの（formatLocalDate）は画面が等幅で続ける
  completedDate: '{done}した日',
  completedEmpty: '{done}した{task}はありません',
  // 完了にした親のないタスクの折りたたみを閉じているときの文言。木は行を返さず件数だけ返し、開くと backlog-completed-tasks で行を読む。
  // 完了にした行は、読み直すまでこの件数に入らない
  backlogFolded: '親のない{done} {count} 件を折りたたんでいます',
  // 画面の題名の「画面」の部分。画面（バックログ）とワークスペースの両方が分かる形にする。{name} はワークスペースの名前
  backlogPageName: '{backlog}・{name}',
  // 未完了が0件で、完了した親のないタスクがあるとき、折りたたみの行の上に出す
  backlogNoOpenTitle: '未完了の{task}はありません',
  backlogTallyOpen: '未完了の{task}',
  backlogTallyUnscheduled: '{sprint}に入っていない',
  backlogNoOpenText: '次の{task}は、下の空の行に題を入れて作ります。',
  // 絞り込みの帯（見本の design/backlog.html の .toolbar）。{label} は選択欄の名前（{assignee}、{category}、リポジトリ、{epic}）
  filterLabel: '{backlog}の絞り込み',
  backlogSearch: 'タイトル・課題 ID で探す',
  filterAll: '{label}: すべて',
  filterMe: '自分',
  filterNoRepository: 'リポジトリなし',
  filterNoEpic: '{epic}なし',
  // URL の値が選択肢に無い（消えた、別のワークスペースの値）とき、選択欄にその値を残す選択肢
  filterUnknown: '一覧に無い値',
  // 区分とリポジトリの一覧を読めなかったとき、URL の値を残す選択肢（消えたかどうかは分からない）
  filterSelectedUnloaded: '選んでいる値',
  // 絞り込みの結果の読み上げ（常に置いた role="status" の領域）。{count} は種類指定時は課題の数、それ以外は出したサブタスクの数
  filterResultCount: '{count} 件に絞りました',
  filterResultNone: '当たるものはありません',
  // 絞っている間、帯の下に出す。ポイントの合計と完了の件数は絞る前の値のため
  filterTotalsNote: '{points}と件数は、絞る前の全体の値です',
  backlogSummary: '集計',
  backlogFilters: '絞り込み',
  backlogFiltersCount: '絞り込み（{count}条件）',
  backlogPriority: '上ほど優先',
  backlogOrderHelp: '並べ替えの使い方',
  filterClear: '絞り込みを外す',
  // 検索の文字が上限を超えたとき（帯の下に出し、読み直さない）
  searchTooLong: '検索の文字は {max} 字までです',
  searchTooManyWords: '検索の語は {max} つまでです',
  // 絞っている間は並べ替えを出さない（backlogOrderNote の代わりに出す）
  backlogFilterOrderNote: '上にあるものほど優先します。絞り込みを外すと並べ替えられます。',
  backlogNoMatchTitle: '絞り込みに当たるものはありません',
  backlogNoMatchText: '条件を変えるか、絞り込みを外してください。',
  // 絞っているときに作った{task}、{story}、{epic}が、読み直した木に無いとき
  filterHiddenCreated: '作りました。絞り込みに当たらないので表示していません',
  // タスクの行と、完了の操作
  pointsLabel: '{points} {value}',
  doneMarkLabel: '{title}: {done}',
  taskCompleting: '{done}にしています',
  taskGone: 'この{task}は見つかりません。一覧を読み直します',
  pointsUnsetMark: '未',
  pointsUnsetTitle: '未見積もり',
  // 完了の操作の読み上げの名前。同じ名前のボタンが並ぶので、どのタスクかを添える
  taskCompleteLabel: '{complete}: {title}',
  taskCompleted: '{task}を{done}にしました',
  taskCompleteFailed: '{done}にできませんでした。もう一度試してください。',
  taskAlreadyDone: 'この{task}は、すでに{done}です',
  // 完了を戻す（task-reopen。スプリントの画面の完了のカードと、詳細の引き出しの完了の帯）。読み上げの名前は題を添える
  taskReopen: '戻す',
  taskReopenLabel: '{done}を戻す: {title}',
  taskReopening: '{done}を戻しています',
  taskReopened: '{task}の{done}を戻しました',
  // 断られた理由（taskReopenConflictReasons）
  taskReopenNotDone: 'この{task}は{done}していません。一覧を読み直します',
  taskReopenSprintClosed: '終了した{sprint}の中で{done}した{task}は戻せません。一覧を読み直します',
  taskReopenParentDone:
    '{done}した{story}の下の{task}は戻せません。先に{story}の{done}を取り消してください。一覧を読み直します',
  taskReopenChanged: 'ほかの画面で変わったため、戻せませんでした。一覧を読み直します',
  taskReopenFailed: '{done}を戻せませんでした。もう一度試してください。',
  workspaceClosedReadOnly: '終了した{workspace}には書き込めません',

  // 起票のダイアログ
  fieldTitle: 'タイトル',
  taskTitlePlaceholder: '何をするか',
  taskTitleRequired: 'タイトルを入れてください',
  taskTitleTooLong: 'タイトルは {max} 字までです',
  taskTitleInvalidCharacter: 'タイトルに使えない文字（制御文字、ゼロ幅のスペースなど）が含まれています',
  taskCreated: '{backlog}の末尾に足しました',
  taskCreateFailed: '作れませんでした。もう一度試してください。',
  // 親の選択欄。選べるのは、親のないストーリー。{story} {done} は、辞書の言葉を画面が渡す
  taskParent: '親の{story}',
  taskParentTitle: '親の題: {title}',
  taskParentOption: '{title}（{kind}）',
  // {title} は親のストーリーの題
  taskCreatedUnder: '{story}「{title}」の末尾に足しました',

  // バックログの木（ストーリーの行、期日の印）
  storyCreate: '{story}を作る',
  treeRatio: '{done} {value} / {all} pt',
  treeRatioTitle: '{done} / 全体',
  storyFolded: '{done} {count} 件を折りたたんでいます',
  storyNoTasks: '{task}はまだありません',
  storySubtasksLoadFailed: '{task}を読み込めませんでした。',
  storySubtasksUnavailable: 'この課題の{task}の一覧は表示できません。',
  dueOverdue: '{due}切れ {date}',
  dueToday: '今日まで',
  dueThisWeek: '今週 {date}',

  // ストーリーの欄（作るダイアログと、直す引き出しが同じ文言を使う）
  fieldBody: '本文',
  fieldLink: 'リンク',
  storyTitleExample: '〇〇として、△△のために、□□したい',
  storyTitleHint: '「{example}」の形で、ユーザーの視点から書けます。',
  storyTitleDraftHint: '「{example}」の形で、ユーザーの視点から書けます。Enter で作成します。',
  storyTitlePlaceholder: 'どこまで進めば区切りか',
  linkPlaceholder: 'https://',
  fieldTextTooLong: '{field}は {max} 字までです',
  fieldTextInvalidCharacter: '{field}に使えない文字（改行とタブ以外の制御文字、ゼロ幅のスペースなど）が含まれています',
  linkInvalid: 'http か https で始まる URL を入れてください',
  linkTooLong: 'リンクは {max} 字までです',
  storyCreated: '{story}を作りました',
  storyGone: 'この{story}は見つかりません。一覧を読み直します',
  storyReadOnly: '終了した{workspace}の{story}は、読み取りだけできます',
  // ストーリーのダイアログと引き出し専用の文言（タスクの文言を流用しない）
  storyTitleRequired: 'タイトルを入れてください',
  storyTitleTooLong: 'タイトルは {max} 字までです',
  storyTitleInvalidCharacter: 'タイトルに使えない文字（制御文字、ゼロ幅のスペースなど）が含まれています',
  storyCreateSubmit: '作る',
  storyCreating: '作っています',
  storyCreateFailed: '作れませんでした。もう一度試してください。',
  // 画面の検査を通った後に、サーバーが 400 で断ったとき。どの欄かは分からない
  storyBadRequest: '入力を受け付けられませんでした。内容を確かめて、もう一度試してください。',
  storyLoadFailed: 'この{story}を読み込めませんでした。もう一度試してください。',
  dueInvalid: '{due}は正しい日付で入れてください',
  startInvalid: '{start}は正しい日付で入れてください',
  // 開始日が期日より後になる保存を、サーバーが 400（start_after_due）で断ったとき。開始日の欄の近くに出す（期日を直して食い違ったときも）
  startAfterDue: '{start}は{due}以前にしてください',
  // ほかの人が先に直した期日が未設定だったとき、「今の内容は「…」です」に入れる言葉
  dueUnset: '{due}なし',
  startUnset: '{start}なし',
  storyLinkOpen: '開く',
  storyLinkOpenLabel: 'リンクを新しいタブで開く',
  // 木の行の開閉のボタンの読み上げの名前。{title} はストーリーの題
  treeOpen: '{title}を開く',
  treeClose: '{title}を閉じる',

  // バックログの並べ替えと親の移動。{title} は動かす行の題
  // {epic} {story} {task} は、辞書の言葉を画面が渡す
  backlogOrderNote:
    '上にあるものほど優先します。{epic}、{story}、{task}は、行の「⋯」のメニューの「上へ」「下へ」か、行の中にフォーカスを置いて Alt と ↑ ↓ で並べ替えます。',
  // つまみのドラッグに触れる文。つまみを出さない狭い幅と指の画面では、この文も隠す（.drag-note）
  backlogDragNote: '行の先頭のつまみをドラッグしても並べ替えられます。',
  // 親なしの段が空のとき、行をつかんでいる間だけ出す落とし先
  dropSlotTask: '親なしの{task}へ移す',
  dropSlotStory: '親なしの{story}へ移す',
  // 行の「⋯」のボタンとメニューの名前。同じボタンが並ぶので、どの行かを添える
  rowMenuLabel: '操作: {title}',
  rowMenuTitle: '操作',
  moveUp: '上へ',
  moveDown: '下へ',
  // 同じ名前のボタンが並ぶので、どの行かを添える
  moveUpLabel: '上へ: {title}',
  moveDownLabel: '下へ: {title}',
  moveParent: '親を移す',
  moveParentLabel: '親を移す: {title}',
  // 並べ替えの読み上げ。{index} は同じ親の中で何番目か
  moveAnnounced: '「{title}」を {index} 番目に移しました',
  // 親を移したときの知らせ。{parent} は移す先のストーリーの題
  moveAnnouncedUnder: '「{title}」を{story}「{parent}」の末尾へ移しました',
  moveAnnouncedRoot: '「{title}」を親なしの末尾へ移しました',
  // ドラッグで、親を変えて途中に入れたときの知らせ。移した先の親と、{index} 番目を伝える
  moveAnnouncedAtUnder: '「{title}」を{story}「{parent}」の {index} 番目に移しました',
  moveAnnouncedAtUnderEpic: '「{title}」を{epic}「{epicTitle}」の{story}「{parent}」の {index} 番目に移しました',
  moveAnnouncedAtRoot: '「{title}」を親なしの {index} 番目に移しました',
  moveFailed: '移せませんでした。一覧を読み直します',
  moveConflict: 'ほかの画面で変わったため、移せませんでした。一覧を読み直します',
  moveParentDone: '{done}した{story}の下へは移せません。一覧を読み直します',
  moveParentSprintClosed: '終了したか削除した{sprint}に入っている{story}の下へは移せません。一覧を読み直します',
  // 動かした行か、直前の行か、親が見つからなかった（404）。どれが消えたかは分からない
  moveGone: '一覧が変わったため移せませんでした。一覧を読み直します',
  subtaskCannotHaveChildren: '{task}の下には{task}を置けません。',
  moveTaskDone: 'この{task}は{done}しています。一覧を読み直します',
  // 動かしている間に一覧が読み直され、まだ送っていなかった移動を捨てたとき
  moveReloaded:
    '動かしている間に一覧が読み直されたため、一覧を読み直しました。並びが変わっていなければ、もう一度動かしてください',
  // 端の行で Alt と ↑ ↓ を押したときの読み上げ
  moveAtTop: 'いちばん上です',
  moveAtBottom: 'いちばん下です',
  // 親を移すダイアログ。見出しに、どのタスクを動かすかを添える
  moveParentTitle: '「{title}」の親を移す',
  moveParentField: '移す先',
  moveParentNone: '親なし',
  moveParentHint: '移す先の末尾に置きます。',
  moveParentSubmit: '移す',
  // ストーリーの親（エピック）を移すときの、完了した{epic}が移す元か移す先のとき（向きは問わない）の知らせ
  moveEpicDone: '{done}した{epic}の配下からも配下へも、{story}を移せません。一覧を読み直します',

  // エピックの行（木の最上段）。{title} はエピックの題
  epicCreate: '{epic}を作る',
  epicCleared: '完了',
  epicNoStories: '{story}はまだありません',
  // エピックのダイアログ（作るときも直すときも同じ欄）。欄の文言はストーリーのダイアログと同じ項目を使う
  epicTitlePlaceholder: '何を成し遂げるか',
  epicCreated: '{epic}を作りました',
  epicSaved: '{epic}を保存しました',
  epicGone: 'この{epic}は見つかりません。一覧を読み直します',
  epicReadOnly: '終了した{workspace}の{epic}は、読み取りだけできます',
  epicLoadFailed: 'この{epic}を読み込めませんでした。もう一度試してください。',
  // エピックのダイアログ専用の文言（ストーリーのダイアログの文言を流用しない）
  epicTitleRequired: 'タイトルを入れてください',
  epicTitleTooLong: 'タイトルは {max} 字までです',
  epicTitleInvalidCharacter: 'タイトルに使えない文字（制御文字、ゼロ幅のスペースなど）が含まれています',
  epicCreateSubmit: '作る',
  epicCreating: '作っています',
  epicCreateFailed: '作れませんでした。もう一度試してください。',
  // 木の空の行（題を打って Enter で作る）
  treeAddEpic: '{epic}を足す',
  treeAddStory: '{story}を足す',
  treeAddStoryUnder: '{story}を足す: {title}',
  treeAddTask: '{task}を足す',
  // 木の末尾の1つの行で、足す種類を選ぶ（{epic}、{story}、{task}）。選んだ種類は欄の案内文と読み上げの名前に出る
  treeAddKind: '足す種類',
  // 親の{story}が完了していた（読み直して、空の行を消す）
  treeAddTaskParentDone: 'この{story}は{done}したので、{task}を足せません。一覧を読み直します',
  draftPlaceholder: '{label}（題を打って Enter）',
  treeAddSending: '作っています',
  // 親の{epic}が完了になっていた（読み直して、空の行を消す）
  treeAddParentDone: 'この{epic}は{done}したので、{story}を足せません。一覧を読み直します',
  epicSave: '保存する',
  epicSaving: '保存しています',
  epicSaveFailed: '保存できませんでした。もう一度試してください。',
  // 画面の検査を通った後に、サーバーが 400 で断ったとき。どの欄かは分からない
  epicBadRequest: '入力を受け付けられませんでした。内容を確かめて、もう一度試してください。',
  epicLoading: '読み込んでいます',
  epicLinkOpen: '開く',
  epicLinkOpenLabel: 'リンクを新しいタブで開く',
  // エピックの画面（/[slug]/w/[id]/epics/[epicId]）。見出しの横の「直す」は、エピックのダイアログを開く
  epicPageBack: '{backlog}へ戻る',
  epicPageEdit: '{epic}を直す',
  // エピックの引き出しの下の、エピックの画面（作成者、完了）へのリンク
  epicOpenPage: '{epic}の画面を開く',
  epicPageTallyDone: '{done}の{points}',
  epicPageTallyRemaining: '残りの{points}',
  epicPageRequest: '概要',
  // 見える文字のない見出し（概要の節の名前）
  epicPageOverview: '{epic}の本文',
  // 直した後の読み直しに失敗したとき。画面は前に読んだ値のまま
  epicPageStale: '最新の内容を読み込めませんでした。表示は前に読んだ内容です。',
  epicPageStories: '配下の{story}',
  // エピックの完了と取り消し。操作は作成者とリーダーだけに出す。完了にできない理由は、押せない操作の横に出す
  epicClearPanel: '{epic}の{done}',
  epicClearNoteOpen: '未完了の{story}が {count} 件残っているあいだは、{done}にできません。',
  epicClearNoteEmpty: '{story}が1件も無い{epic}は、{done}にできません。{story}を足して、すべて{done}にすると押せます。',
  epicClearNoteReady: '配下の{story}はすべて{done}になっています。{epic}を{done}にできます。',
  epicClearNoteCleared: '{done}を取り消すと、{done}の印が外れます。',
  epicReopen: '{done}を取り消す',
  epicClearing: '{epic}を{done}にしています',
  epicReopening: '{epic}の{done}を取り消しています',
  epicClearedToast: '{epic}を{done}にしました',
  epicReopened: '{epic}の{done}を取り消しました',
  // 断られたとき。画面は読み直す
  epicClearOpenStories: '未完了の{story}が残っているため、{done}にできません。最新の内容を表示しています',
  epicClearEmpty: '{story}が1件も無いため、{done}にできません。最新の内容を表示しています',
  epicClearAlready: 'この{epic}は、すでに{done}です。最新の内容を表示しています',
  epicNotCleared: 'この{epic}は{done}していません。最新の内容を表示しています',
  epicClearForbidden: '{done}にできるのは、{requester}と{leader}だけです',
  epicClearGone: '{epic}が見つからないか、{workspace}に所属していないため、{done}にも取り消しにもできません',
  epicClearChanged: 'ほかの画面で変わったため、できませんでした。最新の内容を表示しています',
  epicClearFailed: '{done}にできませんでした。もう一度試してください',
  epicReopenFailed: '{done}を取り消せませんでした。もう一度試してください',
  // 進み具合の棒の読み上げ（kit.js の progress の aria-label）と、棒の横の数
  progressLabel: '{done} {value} / {all} {points}',
  progressValue: '{value} / {all} pt',
  progressCompleted: '{done} {value} / {all} pt',
  progressCompletedPercent: '{done} {value} / {all} pt（{percent}%）',
  progressPercent: '（{percent}%）',
  progressElapsed: '経過 {day} / {length} 日（{percent}%）',
  sprintBoardRemaining: '残り {days} 日',
  epicPageNotFoundTitle: '{epic}が見つかりません',
  epicPageNotFoundText: '削除されたか、この{workspace}にない{epic}です。',
  // 親の選択欄で、親のないストーリーをまとめる見出し
  parentRootGroup: '親なしの{story}',
  // タスクを、エピックの下のストーリーへ移したときの知らせ。{epicTitle} は親のストーリーの親のエピックの題
  moveAnnouncedUnderEpic: '「{title}」を{epic}「{epicTitle}」の{story}「{parent}」の末尾へ移しました',

  // ストーリーの完了と取り消し。{title} はストーリーの題。同じ名前のボタンが並ぶので、読み上げの名前に題を添える
  // 配下に未完了のタスクが残っているあいだ、完了の操作の横に出す
  storyRemaining: '残り {count} 件の{task}',
  // 押せない理由の全文。ストーリーの引き出しの完了の帯で、見えない文字で置き、「完了にする」の aria-describedby から指す
  storyRemainingNote: '未完了の{task}が残っているあいだは{done}にできません',
  // 親のエピックが完了しているとき、「取り消す」の横に出す
  storyReopenBlocked: '{done}した{epic}の下の{story}は取り消せません',
  // 親のエピックが完了しているとき、「完了にする」（メニューの項目）の横に出す（完了にすると取り消せなくなるため、断る）
  storyCompleteBlocked: '{done}した{epic}の下の{story}は{done}にできません',
  // 無効の「完了にする」を押して読み直した結果、残りが無くなっていたときの読み上げ
  storyRecheckedOpen: '残りの{task}は 0 件になりました。{done}にできます',
  storyReopen: '取り消す',
  storyReopenLabel: '{done}を取り消す: {title}',
  storyCompleting: '{done}にしています',
  storyReopening: '{done}を取り消しています',
  storyCompleted: '{story}を{done}にしました',
  storyReopened: '{story}の{done}を取り消しました',
  storyOpenTasks: '未完了の{task}が残っているため、{done}にできません。一覧を読み直します',
  storyAlreadyDone: 'この{story}は、すでに{done}です。一覧を読み直します',
  storyNotDone: 'この{story}は{done}していません。一覧を読み直します',
  storyCompleteParentDone: '{done}した{epic}の下の{story}は、{done}にできません。一覧を読み直します',
  storyReopenParentDone: '{done}した{epic}の下の{story}は、取り消せません。一覧を読み直します',
  storyCompletionChanged: 'ほかの画面で変わったため、できませんでした。一覧を読み直します',
  storyReopenSprintClosed:
    '終了した{sprint}で{done}にした{story}は、取り消せません。続きの作業は、新しい{story}を起票して先の{sprint}に入れてください。一覧を読み直します',
  storyCompleteFailed: '{done}にできませんでした。もう一度試してください。',
  storyReopenFailed: '取り消せませんでした。もう一度試してください。',

  // 組織の選択と、枠の外の画面（組織の切り替え、見つからない、運用の仮の画面）
  // 全組織のダッシュボード（/）の組織の面の見出し。組織ごとのまとまりに、その組織で所属する{workspace}を並べる
  paneOrganizations: '組織',
  dashboardWorkspacesLoadFailed: '{workspace}を読み込めませんでした。',
  dashboardWorkspacesRefreshFailed: '{workspace}の一覧を新しくできませんでした。前に読んだ一覧を出しています。',
  // 組織ごとのワークスペースの一覧の読み上げの名前。{organization} は組織の名前（自分用は「自分用」）
  dashboardWorkspaceListLabel: '{organization}で所属する{workspace}',
  dashboardWorkspacesFailedOrganization: '{workspace}を読み込めませんでした。組織のホームから開けます。',
  dashboardWorkspacesOmitted: '{workspace}は読み込んでいません。組織のホームから開けます。',
  dashboardNoWorkspace: '所属する{workspace}はありません。',
  // 自分用の面。自分用の{organization}がまだ無い人に、作る入口と一緒に出す
  dashboardPersonalMissing: '自分だけで使う{workspace}を置く「{personal}」を作れます。期限はなく無料です。',
  // 自分用の面の、自分用のホームへ入る行の名前。面の見出しが既に「自分用」なので、行では組織の名前を繰り返さない
  dashboardPersonalHome: 'ホーム',
  // 同じ行の読み上げの名前。リンクの一覧では面の見出しが聞こえないので、自分用のホームであることと行き先を伝える
  dashboardPersonalHomeLabel: '{personal}のホーム {address}',
  // チーム用の{organization}が無く、自分用だけに入れる人の組織の面
  dashboardNoTeamOrganization: 'チームで使う{organization}はまだありません。管理者から招待が届くと、ここに出ます。',
  organizationChooseNote: 'あとから、画面の左上（狭い幅では上の帯）の組織の切り替えで選び直せます。',
  createMyOrganizationAction: '組織を作る',
  createMyOrganizationTitle: '自分の組織を作る',
  createMyOrganizationLead:
    'あなたが{admin}になります。ベータの間は無料で、期限はありません。自分で作れるチーム用の{organization}は、1つのアカウントにつき1つまでです。',
  createMyOrganizationSlugLabel: 'URL の名前（slug）',
  createMyOrganizationSlugExample: '例: sakura-dev',
  createMyOrganizationSlugHint: '英小文字、数字、ハイフンで 2〜40 字。あとから変えられません。',
  // {url} は、入れた slug でできあがる組織の URL（まだ入れていなければ <slug>）
  createMyOrganizationSlugUrl: '{organization}の URL は {url} になります。',
  createMyOrganizationNameLabel: '{organization}の名前',
  createMyOrganizationNameExample: '例: さくら開発',
  createMyOrganizationNameHint: '{max} 字までです。',
  createMyOrganizationSlugRequired: 'URL の名前を入れてください。',
  createMyOrganizationSlugFormat: '英小文字、数字、ハイフンで2〜40字にしてください。',
  createMyOrganizationSlugReserved: 'この名前はサービスが使うため、{organization}の名前にできません。',
  createMyOrganizationSlugTaken: 'この URL の名前はすでに使われています。別の名前を入れてください。',
  createMyOrganizationNameRequired: '{organization}の名前を入れてください。',
  createMyOrganizationNameLong: '{organization}の名前は {max} 字までです。',
  createMyOrganizationNameInvalid:
    '{organization}の名前に使えない文字（制御文字、行や段落の区切り、向きを変える文字、見えない空白や演算子）が含まれています。',
  createMyOrganizationTrialLimit:
    'お試し中の{organization}は、1つのアカウントにつき1つまでです。入れる{organization}は「ダッシュボードへ」から開けます（停止している{organization}には入れません）。継続して使う場合は、運用者に問い合わせてください。',
  createMyOrganizationTrialLimitLink: 'ダッシュボードへ',
  // ベータの間（お試しの期限が無い間）の、自分で作れるチーム用の組織の上限（create-my-organization の team_limit）
  createMyOrganizationTeamLimit:
    '自分で作れるチーム用の{organization}は、1つのアカウントにつき1つまでです。入れる{organization}は「ダッシュボードへ」から開けます（停止している{organization}には入れません）。もう1つ必要なときは、運用者に問い合わせてください。',
  createMyOrganizationRateLimited: '短い間に操作が重なりました。しばらくしてから、もう一度試してください。',
  createMyOrganizationInvalid: '入力を受け付けられませんでした。内容を確かめてください。',
  createMyOrganizationFailed: '{organization}を作れませんでした。もう一度試してください。',
  createMyOrganizationSubmit: '{organization}を作る',
  createMyOrganizationSubmitting: '{organization}を作っています',
  // 自分用の組織（kind が personal。1人だけで、招待も{admin}の指名もできない）。名前は固定で、画面はこの語で出す
  personalOrganizationName: '自分用',
  createPersonalOrganizationAction: '自分用を作る',
  createPersonalOrganizationTitle: '自分用の{organization}を作る',
  createPersonalOrganizationLead:
    '自分だけで使う{organization}を作ります。あなたが{admin}になります。期限はなく無料で使えますが、人を招待したり、{admin}を増やしたりはできません。1つのアカウントにつき1つまでです。',
  createPersonalOrganizationLimit:
    '自分用の{organization}は、1つのアカウントにつき1つまでです。入れる{organization}は「ダッシュボードへ」から開けます（停止している{organization}には入れません）。',
  createPersonalOrganizationFailed: '自分用の{organization}を作れませんでした。もう一度試してください。',
  createPersonalOrganizationSubmit: '自分用を作る',
  createPersonalOrganizationSubmitting: '自分用の{organization}を作っています',
  organizationList: 'ダッシュボード',
  // 組織の切り替えのボタンと一覧の読み上げの名前。{name} はボタンに見える文字の並び
  organizationSwitchLabel: '{name}。組織を切り替える',
  organizationListLabel: '入れる組織',
  // 一覧には、所属していない管理者が開いているものの行も入るので、「所属する」とは言わない
  workspaceListToggleLabel: '{workspace}の一覧を開閉',
  workspaceNavListLabel: '{workspace}の一覧',
  organizationMoving: '移っています',
  invitationsBadge: '届いた招待あり',
  invitationsReceived: '招待が届いています',
  noOrganizationTitle: '入れる組織がありません',
  noOrganizationText:
    '管理者から招待が届くと、ここに出ます。自分で{organization}を作って始めることもできます（ベータの間は無料です）。自分だけで使う「{personal}」を作ることもできます。',
  // 入れる組織も招待も無く、停止していなければ入れた{organization}だけがある人
  noOrganizationSuspendedText:
    '停止している{organization}があります。下の「停止している{organization}」を見てください。',
  // 入れる組織は無いが、届いた招待がある人
  organizationChooseInvitedLead: 'まだ入れる組織がありません。届いた招待から組織を選び、承諾すると入れます。',
  invitationsHeading: '届いた招待',
  invitationPending: '承諾待ちの招待があります',
  invitationsNote: 'すべての組織に届いた招待を、組織ごとにまとめて出します。押すと、承諾するか辞退するかを選べます。',
  // 停止していなければ入れた{organization}が停止しているとき（組織の選択の画面）。押せる行にはしない
  suspendedOrganizationsHeading: '停止している{organization}',
  suspendedOrganizationStatus: '停止しています',
  suspendedOrganizationsNote:
    '停止している{organization}には、停止している間は入れません。再開については、運用者に問い合わせてください。',
  // 招待の画面（/<slug>/invitations と、組織に入れず招待だけがある人の組織の画面）。
  // {organization} は組織の名前、{workspace} はワークスペースの言葉、{name} はワークスペースの名前
  invitationInboxLead: '{organization}から届いた招待です。承諾すると、その{workspace}に入れます。',
  invitationInboxEmptyTitle: '承諾待ちの招待はありません',
  invitationInboxEmptyText: 'この組織に届いた招待は、承諾か辞退が済んだか、取り消されました。',
  // 届いた招待の文。招待の画面とマイプロフィールで同じ形にする。{organization} は組織の名前、{inviter} は招待した人の名前、
  // {role} はロール、{date} は招待した日（月/日。formatMonthDay）
  invitationLine: '{organization}の{inviter}さんから、{role}として招かれました（{date}）',
  invitationInboxClosed: 'この{workspace}は終了しているため、承諾できません。辞退はできます。',
  invitationAccept: '承諾する',
  invitationDecline: '辞退する',
  invitationAcceptLabel: '{name}への招待を承諾する',
  invitationDeclineLabel: '{name}への招待を辞退する',
  invitationAccepting: '招待を承諾しています',
  invitationDeclining: '招待を辞退しています',
  invitationDeclined: '招待を辞退しました',
  invitationErrorNotFound: '招待が見つかりませんでした。取り消されたか、別のアカウントに宛てた招待です。',
  invitationErrorChanged: '招待の状態が変わっていました。取り消されたか、承諾か辞退が済んでいます。',
  invitationErrorClosed: 'この{workspace}は終了したため、承諾できませんでした。',
  invitationErrorAlreadyMember: 'もうこの{workspace}に所属しています。',
  invitationErrorUnreachable: '通信できませんでした。時間をおいてもう一度試してください。',
  invitationErrorFailed: '招待を処理できませんでした。時間をおいてもう一度試してください。',
  // 組織に入れる人が招待の画面から組織の画面へ戻るリンク。組織の名前は入れない（区切りの無い長い名前で、狭い幅からはみ出さないように）
  invitationInboxBack: '組織の画面へ戻る',
  invitationAccepted: '招待を承諾しました',
  organizationNotFoundTitle: '組織が見つかりません',
  organizationNotFoundText: 'URL が違うか、入れない組織です。',
  // 組織の枠の停止の画面（API が 403 の organization_suspended を返したとき）
  organizationSuspendedTitle: '組織は停止しています',
  organizationSuspendedText: 'この組織は停止しています。運用者に問い合わせてください。',
  operatorOpen: '運用の画面へ',
  pageOperator: '運用',
  // フィードバックの閲覧（/operator/feedback/[id]）。見られるのは利用者が自分で送った分だけ
  pageOperatorFeedback: 'フィードバック',
  operatorFeedbackNotice:
    '利用者が自分で送った文、画面の URL、アカウントの ID、画像だけを見られます。{organization}の中のデータは見られません。送られて 180 日で消えます。',
  operatorFeedbackText: '送られた文',
  operatorFeedbackUrl: '送った画面',
  operatorFeedbackUrlNone: '残していません（招待と認証の画面から送られた）',
  operatorFeedbackRoute: '画面の経路',
  operatorFeedbackRouteNone: '既知の経路に合いませんでした',
  operatorFeedbackAccount: 'アカウントの ID',
  operatorFeedbackSubmittedAt: '送った日時',
  operatorFeedbackImages: '画像',
  operatorFeedbackImagesNone: '画像は添えられていません',
  operatorFeedbackImageDownload: '画像 {number} をダウンロード（{type}、{size}）',
  operatorFeedbackImageAlt: '画像 {number}',
  operatorFeedbackImageFailed:
    '画像 {number} を読み込めませんでした。ページを開き直してください。直らないときは、Cloudflare の R2 の feedback/ で画像を確かめてください。',
  operatorFeedbackNotFoundTitle: 'フィードバックが見つかりません',
  operatorFeedbackNotFoundText: 'ID が違うか、送られて 180 日がたって消えました。',
  // 運用の画面。{organization} {admin} は、それぞれ辞書の同じ名前の項目で埋める
  operatorNotice:
    '運用者は{organization}の中（サブタスク、メンバー、記録、添付ファイルの中身など）を見られません。ここに出すのは名前、slug、状態と、数、上限、日時だけです。',
  operatorEmptyTitle: '{organization}がまだありません',
  operatorEmptyText: '{organization}を作り、最初の{admin}を指名してください。',
  operatorCreate: '{organization}を作る',
  operatorColumnOrganization: '{organization}・slug',
  operatorSelfCreated: '自分で作った組織',
  // 名前の列の種類の印（自分用の組織は kind が personal、それ以外はチーム用）。自分用の行は人数 / 上限と管理者の状態を出さない
  operatorKindTeam: 'チーム用',
  operatorKindPersonal: '自分用',
  operatorDetails: '詳細',
  operatorStatusTrialExpired: 'お試し期限切れ',
  operatorStatusCancellation: '解約',
  operatorStatusAdminNone: '{admin}不在',
  operatorStatusAdminExpired: '招待期限切れ',
  operatorStatusSuspended: '停止中',
  operatorStatusAdminPending: '指名待ち',
  // 組織ごとの集計の列。{workspace} {task} は辞書の同じ名前の項目で埋める
  operatorColumnSeats: '人数 / 上限',
  operatorColumnWorkspaces: '{workspace}の数',
  operatorColumnTasks: '{task}の数',
  operatorColumnQuota: '添付・Wiki / 上限',
  operatorColumnLastUsed: '最後に使われた日時',
  // {used} は人数、{limit} は人数の上限。空白は不可分の空白（U+00A0）で、積んだ行でも数の間で割れない
  operatorSeats: '{used} / {limit}',
  operatorSeatsFull: '上限に達した',
  // 自分用の行の人数 / 上限の列。値は無い（空）ことを示すダッシュ
  operatorSeatsNone: '—',
  // ダッシュは読み上げで意味が伝わらないので、見た目のダッシュは読み上げから外し、同じ場所に見えない文言を添える
  operatorSeatsNoneLabel: '本人1人だけ',
  // {size} は GB か MB の数（1 GB 未満は MB。src/lib/format.ts の quotaSize）。空白は不可分の空白
  operatorQuotaSize: '{size} GB',
  operatorQuotaSizeMb: '{size} MB',
  // 名前の列の2行目。{slug} は組織の slug、{date} は作った日時（ブラウザのタイムゾーン。format-datetime.ts）
  operatorCreatedLabel: '作成',
  operatorNeverUsed: 'まだ使われていない',
  // 一覧の印。{date} は停止した日と、解約で消す予定日。どちらも UTC の日付（消す予定日を UTC の日付で数えるのにそろえる）
  operatorSuspended: '停止 {date}',
  operatorPurgeOn: '{date} に消す',
  operatorActionsHeader: '操作',
  // 組織の停止と再開。{organization} は辞書の同じ名前の項目、{name} は組織の名前
  operatorSuspendAction: '停止する',
  operatorResumeAction: '再開する',
  operatorSuspendLabel: '「{name}」を停止する',
  operatorResumeLabel: '「{name}」を再開する',
  operatorSuspendTitle: '{organization}を停止する',
  operatorSuspendText:
    '「{name}」を停止します。停止すると誰も入れなくなり、取り込みと日をまたぐ処理も止まります。データは残り、再開すれば元どおりに使えます。',
  operatorSuspendReason: '停止の理由',
  operatorSuspendTemporary: '一時的に止める',
  operatorSuspendTemporaryHint: '支払いの遅れなど。消す予定は立てません。',
  operatorSuspendCancellation: '解約',
  // {days} は PURGE_AFTER_DAYS（src/shared/operations/operator/organization-suspend.ts）
  operatorSuspendCancellationHint:
    '停止から {days} 日後に、運用の手順でデータをすべて消します。消す予定日の当日までは再開できます。過ぎると、再開も停止の理由の切り替えもできません。',
  operatorSuspending: '停止しています',
  operatorResuming: '再開しています',
  operatorSuspendDone: '「{name}」を停止しました',
  operatorResumeDone: '「{name}」を再開しました',
  // 停止中の組織の停止の理由を、再開せずに切り替える（停止した日時は変えない）
  operatorChangeAction: '停止の理由を変える',
  operatorChangeLabel: '「{name}」の停止の理由を変える',
  operatorChangeTitle: '停止の理由を変える',
  operatorChangeText: '「{name}」の停止の理由を選び直します。停止した日時は変わらず、再開しなくても切り替えられます。',
  operatorChangeTemporaryHint: '消す予定を取り消します。',
  operatorChangeCancellationHint:
    '切り替えた日から {days} 日後に、運用の手順でデータをすべて消します。消す予定日の当日までは再開できます。過ぎると、再開も停止の理由の切り替えもできません。',
  // 開いた直後は今の理由が選ばれていて「変える」を押せないので、その理由と次にできることを伝える
  operatorChangeUnchangedHint: '今の理由です。別の理由を選ぶと変えられます。',
  operatorChangeSubmit: '変える',
  operatorChanging: '変えています',
  operatorChangeDone: '「{name}」の停止の理由を変えました',
  operatorChangeFailed: '停止の理由を変えられませんでした。もう一度試してください。',
  operatorSuspendFailed: '{organization}を停止できませんでした。もう一度試してください。',
  operatorResumeFailed: '{organization}を再開できませんでした。もう一度試してください。',
  // 別の画面で先に操作されていた（409）。停止した状態か再開した状態かは言い切らず、読み直した一覧を見てもらう
  operatorStateChanged: '「{name}」の状態が変わっていました。一覧で状態を確かめてください',
  // 見つからない、または操作できない（404、403）
  operatorUnavailable:
    '「{name}」を操作できませんでした。見つからないか、操作できない状態です。一覧で状態を確かめてください',
  // 解約で消す予定日を過ぎた組織（一覧の purge_due、操作の 409 の purge_due）。消している途中で戻さないよう、再開と
  // 一時的な停止への切り替えはサーバーが断る。一覧の行では「停止の理由を変える」と「再開する」の代わりに出す
  // {admin} は辞書の同じ名前の項目。管理者の指名し直しも、消している途中で組織の中に行を足さないよう断る
  operatorPurgeDue: '消す予定日を過ぎたので、再開も停止の理由の切り替えも{admin}の指名もできません',
  // 自分用の組織には{admin}の指名の操作が無いので、挙げない
  operatorPurgeDuePersonal: '消す予定日を過ぎたので、再開も停止の理由の切り替えもできません',
  operatorReassignPurgeDue: '「{name}」は消す予定日を過ぎたので、{admin}を指名できません',
  // 一覧を開いた後に日付が変わり、操作が purge_due で断られたときのトースト。{name} は組織の名前
  operatorResumePurgeDue: '「{name}」は消す予定日を過ぎたので再開できません',
  operatorChangePurgeDue: '「{name}」は消す予定日を過ぎたので、停止の理由を変えられません',
  operatorAdminNone: '{admin}がいない',
  operatorAdminPending: '{admin}は指名済み、ログイン待ち',
  operatorAdminExpired: '{admin}の招待の URL は期限切れ',

  // 人数と添付ファイルの上限を変えるダイアログ（design/kit.js の changeQuota）。{name} は組織の名前、{organization} は辞書の同じ名前の項目。
  // 使用量は添付ファイルと Wiki の合計で、一覧を読んだときの値。
  operatorQuotaAction: '人数と容量の上限を変える',
  operatorQuotaLabel: '「{name}」の人数と容量の上限を変える',
  operatorQuotaTitle: '人数と添付ファイルの上限を変える',
  // {used} は人数、{limit} は人数の上限、{quota} は添付ファイルの上限（operatorQuotaSize か operatorQuotaSizeMb）。
  // 数と「人」の間は不可分の空白（U+00A0）で、折り返しで割れない
  operatorQuotaText:
    '「{name}」の上限を変えます。今は人数 {used} 人（上限 {limit} 人）、添付ファイルと Wiki の合計 {storage}（上限 {quota}）です。',
  operatorQuotaChoices: '新しい上限',
  operatorQuotaTierSmall: '小さい{organization}',
  operatorQuotaTierStandard: '標準',
  // 段階の値。{members} は人数の上限、{quota} は添付ファイルの上限（operatorQuotaSize）
  operatorQuotaTierValue: '{members} 人・{quota}',
  operatorQuotaTierOther: 'ほかの値',
  operatorQuotaTierOtherHint: '51 人以上の{organization}のために値を入れます。',
  operatorQuotaMembersLabel: '人数の上限（人）',
  operatorQuotaSizeLabel: '添付ファイルの上限（GB）',
  // {max} は入れられる値の上限（MEMBER_LIMIT_MAX、ATTACHMENT_QUOTA_MAX_BYTES を GB にした値）を formatCount で3桁ごとに区切った文字
  operatorQuotaMembersInvalid: '人数の上限は 1〜{max} の整数で入れてください。',
  operatorQuotaSizeInvalid: '添付ファイルの上限は 1〜{max} の整数（GB）で入れてください。',
  operatorQuotaNote:
    '人数を今より小さくしても、今いる人はそのまま残り、上限を下回るまで新しい人の招待と管理者への指名だけを止めます。',
  operatorStorageQuotaNote:
    '容量の上限を今の合計より小さくすると、合計が下がるまで新しく添付できません。上限を上げて合計が80%を下回ると、次に80%を超えたときに管理者へまた通知します。合計は一覧を読んだときの値です。',
  operatorStorageBelowUsage: '選んだ上限は今の合計より小さいため、合計が下がるまで新しく添付できなくなります。',
  operatorQuotaHistoryNote: '上限の変更は{organization}の変更の履歴に、運用者の操作として残ります。',
  // 開いた直後は今の上限に合う選択肢が選ばれていて「変える」を押せないので、その理由と次にできることを伝える
  operatorQuotaUnchangedHint: '今の上限です。別の値を選ぶと変えられます。',
  operatorQuotaDone: '「{name}」の上限を変えました',
  operatorQuotaFailed: '上限を変えられませんでした。もう一度試してください。',
  // 書かれたか分からない失敗（5xx、通信の切れ）。閉じると一覧を読み直す
  operatorQuotaFailedUnknown:
    '上限を変えられませんでした。変わっていることもあるので、閉じた後の一覧で確かめてからもう一度試してください。',
  // プラン（organization_contracts）。運用者の画面と組織の変更の履歴で使う。組織の種類の「チーム用」（operatorKindTeam）とは別の語
  planPersonal: 'パーソナル',
  planSmall: 'スモール',
  planTeam: 'チーム',
  planBusiness: 'ビジネス',
  // 料金のプラン名。プロダクトオーナーなどの役割名ではない
  planPro: 'プロ',
  planCustom: '個別',
  operatorPlanCustomHint: '相談して決めた人数と標準の容量',
  operatorPlanCustomSizeLabel: '標準の添付容量（GB）',
  operatorPlanCustomMembersHint: '1〜{max} 人の整数で入力してください。',
  operatorPlanCustomSizeHint: '1〜{max} GB の整数で入力してください。追加容量の口数は、この標準容量に足します。',
  operatorPlanCustomInvalidHint:
    '人数と標準の添付容量を範囲内の整数で入力すると、変更後の上限と超過の注意を確認できます。',
  planCustomLimits: '{terms}（{members} 人・標準 {quota} GB）',
  operatorPlanCustomBase: '標準 {members} 人・{quota} GB',
  billingMonthly: '月払い',
  billingYearly: '年払い',
  // 契約の表示。{plan} はプランの名前、{interval} は支払いの周期
  planTerms: '{plan}・{interval}',
  orgHistoryStorageChanged:
    '追加容量を+10\u00a0GB {from10}\u00a0口・+50\u00a0GB {from50}\u00a0口（{fromInterval}）から+10\u00a0GB {to10}\u00a0口・+50\u00a0GB {to50}\u00a0口（{toInterval}）に変更しました',
  operatorStorageSuspendedNote: '追加容量を変えても停止したままです。使えるようにするには、続けて再開してください。',
  operatorStorageUnitsError: '0〜100 の整数で入力してください。',
  operatorStoragePersonalLower:
    '現在の上限 {current} は、パーソナルの標準容量と追加口数から決まる {next} に下がります。既存のファイルは残ります。',
  operatorStorageTitle: '追加容量を変える',
  operatorStorageLabel: '「{name}」の追加容量を変える',
  operatorStorageText: '「{name}」の追加容量の口数を変えます。',
  operatorStorage10: '＋10 GB の口数',
  operatorStorage50: '＋50 GB の口数',
  operatorStorageUnitsHint: 'それぞれ 0〜100 の整数で入力してください。',
  operatorStorageAfter: '変えた後の添付ファイルと Wiki の上限は {quota} です。',
  operatorStoragePersonalNote:
    'プランはパーソナルのままです。追加容量の料金だけを請求します。人数とワークスペースの上限は変わりません。',
  operatorStorageTeamNote: '追加容量は基本プランと同じ支払いの周期で、まとめて請求します。',
  operatorStorageUnchanged: '今と同じ口数と支払いの周期です。',
  operatorStorageHistoryNote: '変更の履歴に運用者の操作として前後の口数が残ります。',
  operatorStorageDone: '「{name}」の追加容量を変えました',
  operatorStoragePurgeDue: '「{name}」は消す予定日を過ぎたので、追加容量を変えられません',
  operatorStoragePlanRequired: '追加容量を付けるには、先にプランを決めてください。',
  operatorStorageCustomLimitsRequired:
    '追加容量を変えるには、先に「プランを変える」で個別の人数と標準の添付容量を設定してください。',
  operatorStorageFailed: '追加容量を変えられませんでした。もう一度試してください。',
  operatorStorageFailedUnknown:
    '追加容量を変えられませんでした。変わっていることもあるので、閉じた後の一覧で確かめてください。',
  operatorPlanNone: '未契約',
  // 一覧の契約の印の前に、読み上げだけで添える語
  operatorPlanChipPrefix: 'プラン: ',
  operatorPlanAction: 'プランを変える',
  operatorPlanLabel: '「{name}」のプランを変える',
  operatorPlanTitle: 'プランを変える',
  // {terms} は今の契約（planTerms か operatorPlanNone）、{used} は人数、{limit} は人数の上限、{storage} は添付ファイルと Wiki の合計、{quota} は添付ファイルの上限
  operatorPlanText:
    '「{name}」のプランを変えます。今は{terms}で、人数 {used} 人（上限 {limit} 人）、添付ファイルと Wiki の合計 {storage}（上限 {quota}）です。',
  operatorPlanChoices: 'プラン',
  operatorPlanIntervalChoices: '支払いの周期',
  operatorPlanUnchangedHint: '今の契約です。別のプランか支払いの周期を選ぶと変えられます。',
  // {members} は変えた後の人数の上限、{quota} は変えた後の添付ファイルの上限（追加容量を足した値）
  operatorPlanAfter: '変えた後の上限は {members} 人・{quota} です。',
  // 未契約の組織で、今の上限より下がるとき。{members} と {quota} は今の上限
  operatorPlanLimitsLower:
    '今の上限（{members} 人・{quota}）より下がります。契約を付けると、上限を「人数と容量の上限を変える」で値に戻せなくなります。',
  operatorPlanCurrentLimitsLower: 'このプランを保存すると、今の上限（{members} 人・{quota}）より下がります。',
  operatorPlanNote:
    '人数と添付ファイルの上限はプランの値になり、「人数と容量の上限を変える」では変えられなくなります。',
  // {used} は今の人数、{limit} は変えた後の人数の上限
  operatorPlanSeatsOver:
    '今の人数（{used} 人）が、変えた後の上限（{limit} 人）を超えます。今いる人はそのまま残り、上限を下回るまで新しい人の招待と管理者への指名だけを止めます。',
  operatorPlanTrialNote: 'お試しはここで終わり、期限で止まらなくなります。',
  operatorPlanSuspendedNote:
    '停止中の{organization}は、契約しても停止したままです。使えるようにするには、続けて再開してください。',
  operatorPlanHistoryNote: 'プランの変更は{organization}の変更の履歴に、運用者の操作として残ります。',
  operatorPlanDone: '「{name}」のプランを変えました',
  operatorPlanPurgeDue: '「{name}」は消す予定日を過ぎたので、プランを変えられません',
  operatorPlanFailed: 'プランを変えられませんでした。もう一度試してください。',
  operatorPlanFailedUnknown:
    'プランを変えられませんでした。変わっていることもあるので、閉じた後の一覧で確かめてからもう一度試してください。',

  // 組織の作成のダイアログ
  operatorCreateTitle: '{organization}を作る',
  operatorSlugLabel: 'URL の名前（slug）',
  operatorSlugExample: '例: sakura-dev',
  operatorSlugHint: '英小文字、数字、ハイフンで 2〜40 字。あとから変えられません。',
  operatorNameLabel: '表示名',
  operatorNameExample: '例: さくら開発',
  operatorAdminVia: '最初の{admin}のログインの手段',
  operatorGithubName: 'GitHub',
  operatorGoogleName: 'Google',
  operatorGithubUserLabel: 'GitHub のユーザー名',
  operatorGithubUserExample: '例: kotone-dev',
  operatorGithubUserHint:
    'GitHub のユーザー ID に解決します。「確かめる」を押して、指名する人を見て確かめてから作ります。',
  operatorGoogleEmailLabel: 'Google のメールアドレス',
  operatorGoogleEmailExample: '例: mio.hoshino@example.com',
  operatorGoogleEmailHint:
    'その人が招待の URL を開き、このメールアドレスの Google アカウントでログインすると、{admin}として入れます。招待の URL は14日で切れます。',
  operatorPasswordName: 'メールアドレスとパスワード',
  operatorPasswordEmailHint:
    '本人が指名の URL を開き、パスワードの設定または確認をすると、{admin}として入れます。指名の URL は14日で切れます。',
  operatorPasswordEmailInvalid:
    'メールアドレスの形に合いません。英数字などの ASCII の文字だけで、本人のメールアドレスを入れてください。',
  operatorErrorEmailRequired: 'メールアドレスを入れてください。',
  operatorErrorEmailInvalid:
    'メールアドレスの形に合いません。英数字などの ASCII の文字だけで、本人が Google に登録した綴りのまま入れてください。',
  operatorVerify: '確かめる',
  operatorVerifying: '確かめています',
  operatorVerifyLead:
    'この人を最初の{admin}にします。アバター、ユーザー名、表示名が、伝えたい人のものか確かめてください。ユーザー名は 1 字違いでも別の人に当たります。',
  operatorNoDisplayName: '表示名なし',
  operatorGithubId: 'GitHub のユーザー ID {id}',
  operatorCancel: 'やめる',
  operatorSubmit: '作る',
  operatorSubmitting: '作っています',
  operatorErrorSlugRequired: 'slug を入れてください。',
  operatorErrorSlugFormat: '英小文字、数字、ハイフンで 2〜40 字にしてください。',
  operatorErrorSlugReserved: 'この名前はアプリが使うので付けられません。',
  operatorErrorSlugTaken:
    'この slug はもう使われています。今作った{organization}かもしれないので、一覧を確かめてください。このダイアログを閉じると入力は消えます。',
  operatorAlreadyCreated:
    '「{slug}」の{organization}はもう作られています。名前も入力と同じなので、今作ったものと思われます。',
  operatorAlreadyCreatedOther:
    '「{slug}」の{organization}はもう作られています。名前が入力と違うので、この入力で作ったものではないかもしれません。',
  operatorAlreadyCreatedNoAdmin:
    '最初の{admin}が書かれていません。一覧の「{admin}を指名」から、{admin}を指名し直してください。',
  operatorShowCreated: '作られた{organization}の URL を見る',
  // ダイアログの読み上げの領域（常に置き、文字だけを替える）
  operatorLiveVerifying: '確かめています',
  operatorLiveVerified: '確かめました: {name}',
  operatorLiveCreating: '作っています',
  operatorLiveCreated: '作りました',
  operatorLiveExisting: '作られていた{organization}を見ています',
  // 作れたか分からない失敗の後に、読み直した一覧で見つけた組織の表示。{admin} に指名された人は、ここでは分からない
  operatorExistingTitle: '{organization}はもう作られています',
  operatorExistingLead:
    'この slug の{organization}は、もう作られています。次の URL を確かめてください。誰を{admin}に指名したかは、ここでは分かりません。',
  // 招待の URL は作った直後の応答にしか出ないので、ここでは出せない。出し直すには指名し直す（新しい招待の URL が出る）
  operatorExistingAdminPending:
    '指名された{admin}は、まだログインしていません。メールアドレスで指名したときの URL は、ここでは出せません。URL を渡せていなければ、一覧の「{admin}を指名」から指名し直してください。新しい招待の URL が出ます。',
  operatorExistingAdminExpired:
    '指名された{admin}の招待の URL は、期限が切れています。URL はもう出せないので、一覧の「{admin}を指名」から指名し直してください。',
  operatorExistingAdminActive: '{admin}は、もうログインしています。',
  operatorErrorNameRequired: '表示名を入れてください。',
  operatorErrorNameLong: '表示名は 80 字までです。',
  operatorErrorNameInvalid:
    '表示名に使えない文字（制御文字、行や段落の区切り、向きを変える文字、見えない空白や演算子）が含まれています。',
  operatorErrorInvalid: '入力に誤りがあります。内容を確かめてください。',
  operatorErrorVerifyFailed: 'ユーザー名を確かめられませんでした。もう一度試してください。',
  operatorErrorVerifyAgain: 'ユーザー名を直したので、もう一度確かめてください。',
  operatorErrorUserRequired: 'ユーザー名を入れてください。',
  operatorErrorUserNotFound: 'そのユーザー名の人が GitHub にいません。',
  operatorErrorNotUser:
    'GitHub の組織のアカウントなどで、個人のアカウントではありません。ログインできないので指名できません。',
  operatorErrorUserChanged: '確かめたあとに、ユーザー名の持ち主が変わりました。もう一度確かめてください。',
  operatorErrorGithubUnavailable: 'GitHub に届きませんでした。しばらくしてから、もう一度試してください。',
  operatorErrorCreate:
    '{organization}を作れたか分かりません。サーバーでは作られていることがあるので、一覧を確かめてから、もう一度試してください。このダイアログを閉じると入力は消えます。',
  operatorErrorUnreachable: 'サーバーに届きませんでした。',

  // 作った後の表示
  operatorDoneTitle: '{organization}を作りました',
  operatorDoneLead: 'Banmen はメールを送りません。{admin}になる人に、次の URL とログインの手段を伝えてください。',
  operatorDoneUrlLabel: '{organization}の URL',
  operatorCopy: 'コピー',
  operatorCopied: 'URL をコピーしました',
  operatorCopyFailed: 'コピーできませんでした。URL を選んでコピーしてください。',
  operatorDoneTell: 'GitHub の {name} でログインするよう伝えてください。',
  // Google の指名で作った後の表示。招待の URL はこの画面にだけ出る
  operatorInviteLead:
    'Banmen はメールを送りません。{admin}になる人に、次の招待の URL を伝えてください。本人がこの URL を開き、指名したメールアドレスの Google アカウントでログインすると、{organization}に入れます。',
  operatorInviteUrlLabel: '招待の URL',
  operatorInviteCopied: '招待の URL をコピーしました',
  operatorInviteOnce:
    'この URL はこの画面を閉じると二度と出せません。期限は14日（{expires} まで）です。期限までに本人へ伝えてください。',
  // 続けて、メールアドレスを別の要素（等幅で、狭い幅では折り返す）で出す
  operatorInviteTell: '次のメールアドレスの Google アカウントでログインするよう伝えてください。',
  // 招待の URL を失ったときと、期限が切れたときの直し方
  operatorInviteReissue:
    'URL を失ったときや期限が切れたときは、一覧の「{admin}を指名」から指名し直すと、新しい招待の URL が出ます。',

  operatorPasswordInviteLead: 'Banmen はメールを送りません。{admin}になる人に、次の指名の URL を伝えてください。',
  operatorPasswordInviteUrlLabel: '指名の URL',
  operatorPasswordInviteTell: '指名したメールアドレス',
  operatorPasswordInviteCopied: '指名の URL をコピーしました',
  operatorPasswordInviteReissue:
    'URL を失ったときや期限が切れたときは、一覧の「{admin}を指名」から指名し直すと、新しい指名の URL が出ます。',

  // 管理者の指名し直し（一覧の各行のボタンと、そのダイアログ）。{name} は組織の名前
  operatorReassignAction: '{admin}を指名',
  operatorReassignLabel: '「{name}」の{admin}を指名',
  operatorReassignTitle: '{admin}を指名し直す',
  // ダイアログの最初の文。開いたときの一覧の管理者の状態で変える
  operatorReassignLeadNone:
    '「{name}」には今{admin}がいません。新しい{admin}を、GitHub のユーザー名かメールアドレスで指名します。',
  operatorReassignLeadPending:
    '「{name}」の{admin}は指名済みで、まだログインしていません。{admin}を、GitHub のユーザー名かメールアドレスで指名し直します。',
  operatorReassignLeadExpired:
    '「{name}」の{admin}の招待の URL は、期限が切れています。{admin}を、GitHub のユーザー名かメールアドレスで指名し直します。',
  operatorReassignLeadActive:
    '「{name}」には、ログインした{admin}がいます。{admin}が辞めたときなどに、新しい{admin}を、GitHub のユーザー名かメールアドレスで指名します。今の{admin}は外れません。',
  operatorReassignVia: '{admin}のログインの手段',
  operatorReassignGithubUserHint:
    'GitHub のユーザー ID に解決します。「確かめる」を押して、指名する人を見て確かめてから指名します。',
  operatorReassignVerifyLead:
    'この人を{admin}にします。アバター、ユーザー名、表示名が、伝えたい人のものか確かめてください。ユーザー名は 1 字違いでも別の人に当たります。',
  operatorReassignNote:
    'この{organization}のユーザーでなくてもかまいません。指名しても、運用者はこの{organization}の中を見られるようにはなりません。まだログインしていない前の指名は取り消されます。',
  operatorReassignHistoryNote: '指名は{organization}の変更の履歴に、運用者の操作として残ります。',
  operatorReassignSubmit: '指名する',
  operatorReassignSubmitting: '指名しています',
  operatorReassignDoneTitle: '{admin}を指名しました',
  operatorLiveReassigning: '指名しています',
  operatorLiveReassigned: '指名しました',
  // 指名し直しの失敗。409 は、読んでから書くまでに同じ人の行が変わった（何も書かれていない）
  operatorReassignConflict:
    '指名している間に、この{organization}の人の状態が変わりました。一覧を確かめてから、もう一度試してください。',
  // 自分用の{organization}（持ち主1人だけ）。{admin}は増やせないので、もう一度試すよう促さない
  operatorReassignPersonal:
    '自分用の{organization}には{admin}を指名し直せません。持ち主1人だけで使う{organization}です。',
  // GitHub で解決した人が、操作している運用者自身（運用者のアカウントに結んだログイン）だった
  operatorErrorNomineeIsOperator:
    'この GitHub のユーザーは、あなた（運用者）のログインです。運用者は{organization}の中を見ないので、{organization}の人か、{admin}になる人を指名してください。',
  operatorReassignNotFound: 'この{organization}が見つかりません。一覧を確かめてください。',
  operatorReassignFailed: '指名し直せたか分かりません。一覧で{admin}の状態を確かめてから、もう一度試してください。',
  // 書く前に断られた失敗（回数の上限などの 4xx）。何も書かれていない
  operatorReassignRejected:
    '指名し直せませんでした。何も書かれていません。入力を確かめるか、少し待ってから、もう一度試してください。',

  // アカウントのメニュー（組織の中の上の帯）とログアウト。{name} はログインしている人の名前
  accountMenuLabel: '{name}。アカウントのメニュー',
  logout: 'ログアウト',
  logoutMoving: 'ログアウトしています',
  logoutFailed: 'ログアウトできませんでした。時間をおいてもう一度試してください。',
  loggedOut: 'ログアウトしました。',

  // ログインの画面。{organization} {workspace} {leader} は、それぞれ辞書の同じ名前の項目で埋める
  loginTitle: 'ログイン',
  loginErrorOrganizationReauthRequired:
    'この{organization}に入るには、ログインし直してください。API トークンも、ログインし直してから発行し直す必要があります。',
  loginLead:
    'いずれかの{organization}に所属しているか、招待されている人がログインできます。招待されたときの手段でログインしてください。',
  authMoving: '移っています',
  authMovingProvider: '{provider} へ移っています',
  loginWithGithub: 'GitHub でログイン',
  loginWithGoogle: 'Google でログイン',
  loginNote:
    'GitHub と Google は本人確認だけに使います。入れる{organization}が2つ以上あれば、ログインのあとに選びます。',
  // メールアドレスとパスワードでのログイン（POST /api/auth/password/login）。外の手段のボタンの下に、区切りを挟んで欄を置く
  loginDivider: 'または',
  loginEmailLabel: 'メールアドレス',
  loginPasswordLabel: 'パスワード',
  loginWithPassword: 'メールアドレスでログイン',
  loginWithPasswordMoving: 'ログインしています',
  // 違うパスワード、登録の無いメールアドレス、形の合わない入力（401）。どれかは分けない（登録の有無を漏らさない）
  loginErrorInvalidCredentials: 'メールアドレスかパスワードが違います。確かめて、もう一度ログインしてください。',
  // 警告は事実だけを短く言い（3行以内）、次の行動は警告の中のボタン（loginErrorDeniedSignup）と、ボタンの下の案内（loginErrorDeniedHint）に分ける
  loginErrorDenied: 'ログインできませんでした。どの{organization}にも所属しておらず、招待も届いていません。',
  loginErrorDeniedSignup: '会員登録から始める',
  loginErrorDeniedHint:
    '招待された手段（GitHub か Google）と、招待されたアカウントでログインしているか確かめてください。招待がまだなら、{leader}に GitHub のユーザー名か Google のメールアドレスで招待してもらってください。',
  // パスワードが合った後に、入れる{organization}も招待も無いとき（POST /api/auth/password/login の 403 denied）。
  // 招待された手段を確かめる案内は GitHub と Google の人向けなので、パスワードの人には出さない
  loginErrorDeniedPassword:
    'ログインできませんでした。どの{organization}の{workspace}にも所属しておらず、招待も届いていません。ほかの手段で招待されていないか確かめてください。招待がまだなら、{leader}に招待してもらってください。',
  // メールアドレスかパスワードの欄が空のまま送ろうとしたとき。送らずに出す（回数の上限を使わない）
  loginErrorEmptyFields: 'メールアドレスとパスワードを入れてください。',
  // 招待の URL から結べなかったとき。理由（期限切れ、取り消し、別のアカウント、使い済み）は分けず、どのメールアドレスに招待したかも出さない
  loginErrorInvite:
    'この招待の URL は使えません。期限が切れたか、取り消されたか、招待されたのと別のアカウントでログインしています。招待した人に確かめるか、届いた招待の URL をもう一度開いてください。もう入れる{organization}がある人は、下のボタンからそのままログインできます。',
  // /invite を、URL の続き（# 以降）が無いまま開いたとき。秘密は読んだらすぐ URL から消すので、戻る・再読み込みでもここに来る
  inviteUnusable:
    'この招待の URL は使えません。招待の URL を開いた直後の画面だけが使えます。戻る・再読み込みをしたときや、URL が欠けているときは、届いた招待の URL をもう一度開いてください。',
  // 使えない旨の下の出口。戻る・再読み込みで来た人（すでに入れる組織がある人を含む）が行き止まりにならないよう、ログインの画面へ移す
  inviteToLogin: 'ログインの画面へ',
  inviteMoving: 'Google へ移っています',
  // URL を読み終えてボタンを出したときに、読み上げの領域へ入れる（ボタンは URL を置き換えた後に出るため）
  inviteReady: '招待の URL を読みました。「Google でログイン」を押すとログインを始めます。',
  loginErrorRetry: 'ログインを完了できませんでした。もう一度ログインしてください。',
  loginErrorTooMany: 'ログインの試行が多すぎます。しばらく待ってから、もう一度ログインしてください。',
  loginErrorUnavailable:
    'いまログインを受け付けられません。時間をおいてもう一度試してください。続くときは運用者に連絡してください。',
  // ログインの画面の、会員登録への入口。アカウントがまだ無い人向け（ログインのボタンはアカウントを作らない）
  loginSignupLink: '初めての人は会員登録',

  passwordNominationTitle: '管理者の登録',
  passwordNominationRetry: 'もう一度確認する',
  passwordNominationLoading: '指名の URL を確認しています',
  passwordNominationConfirmation: 'パスワード（確認）',
  passwordNominationConfirm: '確認して組織に入る',
  passwordNominationRegister: '登録して組織に入る',
  passwordNominationSubmitting: '登録しています',
  passwordNominationUnusable:
    'この指名の URL は使えません。登録済みの場合はログインしてください。期限切れや取り消しの場合は、運用者に確認してください。',
  passwordNominationTooMany: '試行が多すぎます。しばらく待ってから、もう一度試してください。',
  passwordNominationInvalid: '入力を受け付けられませんでした。表示名とパスワードを確かめてください。',
  passwordNominationNameInvalid: '表示名を1〜100文字で入力してください。改行や制御文字は使えません。',
  passwordNominationPasswordInvalid: 'パスワードは12〜128文字で入力してください。',
  passwordNominationMismatch: 'パスワードと確認欄が一致しません。',
  passwordNominationUnavailable: '手続きを確認できませんでした。もう一度試すか、登録済みの場合はログインしてください。',
  passwordNominationAccountCreated:
    'このメールアドレスにはすでにアカウントがあります。現在のパスワードを入れてください。',

  // 会員登録の画面（/signup。枠の外）。招待の無い人が GitHub か Google でアカウントを作る。パスワードでの登録は無い。
  // 失敗の理由（?error=）はログインの画面に戻して出すので、この画面には出し口を持たない
  signupTitle: '会員登録',
  signupLead:
    'GitHub か Google のアカウントで始められます。個人用は無料で、チームの{organization}もベータの間は無料で使えます。',
  signupWithGithub: 'GitHub で会員登録',
  signupWithGoogle: 'Google で会員登録',
  signupNote:
    'GitHub と Google は本人確認だけに使います。利用規約への同意のあと、プロフィールと個人用のURLを設定します。チーム利用は、その次に選べます。',
  signupLoginLink: 'アカウントがある人はログイン',

  // メンバーの画面（ワークスペースの画面）。{leader} {member} {admin} は、辞書の言葉を画面が渡す。
  // ロールは、リーダーと管理者には選択欄で、一般のメンバーには文字で出す。
  membersPageName: '{members}・{name}',
  membersTallyBelonging: '所属',
  membersTallyInvited: '招待中',
  membersSectionTitle: '所属している人',
  membersTableLabel: '所属している人の一覧',
  membersEmptyTitle: '所属している人はいません',
  membersEmptyText: '招待を承諾した{member}が、ここに並びます。',
  memberRoleHeader: 'ロール',
  memberJoinedHeader: '参加日',
  roleMember: '一般',
  // 承諾待ちの招待。{leader} と {admin} にだけ見える
  invitationsSectionTitle: '承諾待ちの招待',
  invitationsSectionHint: '{leader}と{admin}にだけ見えます',
  invitationsTableLabel: '承諾待ちの招待の一覧',
  invitationsEmptyTitle: '承諾待ちの招待はありません',
  invitationsEmptyText: '招待した人が承諾するまで、ここに並びます。',
  invitationViaHeader: '手段',
  invitedOnHeader: '招待した日',
  loginProviderGithub: 'GitHub',
  loginProviderGoogle: 'Google',
  // Google の招待の期限（作ってから14日）。{date} は YYYY-MM-DD
  invitationExpiresOn: '{date} まで',
  invitationExpired: '期限切れ',
  // 承諾待ちの招待の取り消し（リーダーと管理者）。{name} は招待のときの名前
  invitationActionsHeader: '操作',
  invitationRevoke: '取り消す',
  invitationRevokeLabel: '{name} への招待を取り消す',
  invitationRevoking: '招待を取り消しています',
  invitationRevoked: '招待を取り消しました',
  invitationRevokeChanged: '招待の状態が変わっていました。一覧を読み直しました。',
  invitationRevokeNotFound: '招待が見つかりませんでした。一覧を読み直しました。',
  invitationRevokeFailed: '招待を取り消せませんでした。もう一度試してください。',
  // 所属している人の行の操作。ロールの付け替えと「外す」はリーダーと管理者に、「抜ける」は自分の行に出す。
  // {name} は人の名前、{role} はロールの名前、{workspaceName} は開いているワークスペースの名前、
  // {task} {workspace} {organization} {leader} {admin} は、辞書の言葉を画面が渡す
  memberActionsHeader: '操作',
  memberRoleLabel: '{name}のロール',
  memberRemove: '外す',
  memberRemoveLabel: '{name}を外す',
  memberLeave: '抜ける',
  memberLeaveLabel: '{workspaceName}から抜ける',
  membersActionNote: '外すと、その人の未完了の{task}は担当なしに戻ります。完了の記録は残ります。',
  memberWorking: '{member}を更新しています',
  memberRemoveTitle: '{name}を外しますか',
  memberRemoveText:
    '{name}は{workspace}から外れます。担当していた未完了の{task}は担当なしに戻ります。完了の記録は残ります。戻すには、もう一度招待します。',
  memberLeaveTitle: '{workspaceName}から抜けますか',
  memberLeaveText:
    '担当していた未完了の{task}は担当なしに戻ります。完了の記録は残ります。戻るには、もう一度招待を受けてください。',
  // 管理者でなく、ほかに所属するワークスペースが無い人が抜けるとき
  memberLeaveLastText:
    'ほかに所属している{workspace}が無いので、抜けると、この{organization}に入れなくなります。担当していた未完了の{task}は担当なしに戻ります。完了の記録は残ります。戻るには、もう一度招待を受けてください。',
  memberDemoteTitle: '自分を一般に戻しますか',
  memberDemoteText:
    '一般に戻すと、ロールの付け替え、招待、{member}を外すことができなくなります。{leader}に戻るには、ほかの{leader}か{admin}に頼んでください。',
  memberDemoteConfirm: '一般に戻す',
  // 他人の唯一のリーダーを一般に戻すとき（続けて memberLastLeaderNote を添える）
  memberDemoteOtherTitle: '{name}を一般に戻しますか',
  memberDemoteOtherText: '{name}は一般に戻り、ロールの付け替え、招待、{member}を外すことができなくなります。',
  memberRoleChanged: '{name}を{role}にしました',
  memberRemoved: '{name}を外しました',
  memberLeft: '{workspaceName}から抜けました',
  // 唯一のリーダーが抜ける、外される、自分を一般に戻すときに、確かめのダイアログへ添える
  memberLastLeaderNote: 'この{workspace}の{leader}がいなくなります。新しい{leader}は{admin}が任命します。',
  memberErrorClosed: '終了した{workspace}の{member}は変えられません。画面を読み直しました。',
  memberErrorForbidden: 'この操作ができるのは{leader}と{admin}だけです。画面を読み直しました。',
  memberErrorChanged: '{member}のロールが先に変わっていました。一覧を読み直しました。',
  memberErrorNotFound: 'その人はもう所属していませんでした。一覧を読み直しました。',
  memberRoleFailed: 'ロールを付け替えられませんでした。もう一度試してください。',
  memberRemoveFailed: 'メンバーを外せませんでした。もう一度試してください。',
  memberLeaveFailed: '{workspace}から抜けられませんでした。もう一度試してください。',
  // 「招待する」の節（リーダーと管理者）。ログインの手段は GitHub と Google。
  // {organization} {admin} {workspace} は、辞書の言葉を画面が渡す
  inviteSectionTitle: '招待する',
  inviteSeats: '{organization}の人数 {used} / {limit} 人',
  inviteViaLabel: 'ログインの手段',
  inviteGithubUserLabel: 'GitHub のユーザー名',
  inviteGithubUserExample: '例: kotone-dev',
  inviteGithubUserHint:
    'GitHub のユーザー ID に解決します。「確かめる」を押して、招待する人を見て確かめてから招待します。',
  inviteVerify: '確かめる',
  inviteVerifying: '確かめています',
  inviteVerifyLead:
    'この人を招待します。アバター、ユーザー名、表示名が、招待したい人のものか確かめてください。ユーザー名は 1 字違いでも別の人に当たります。',
  inviteNoDisplayName: '表示名なし',
  inviteGithubId: 'GitHub のユーザー ID {id}',
  inviteSubmit: '招待する',
  inviteSubmitting: '招待しています',
  // 続けて組織の URL を出す（長い URL を折り返せるよう、URL は別の要素にする）
  inviteSendNote:
    'Banmen は招待をメールで送りません。Google の招待は、招待したときに出る招待の URL（14日で切れます）を本人に伝えてください。GitHub の招待は、次の{organization}の URL を伝えてください。',
  // Google の招待。メールアドレスで指し、確かめる手順は無い
  inviteGoogleEmailLabel: 'Google のメールアドレス',
  inviteGoogleEmailExample: '例: mio.hoshino@example.com',
  inviteGoogleEmailHint:
    '招待の URL を作ります。本人がその URL を開き、このメールアドレスの Google アカウントでログインすると、招待を承諾できます。招待の URL は14日で切れます。',
  inviteErrorEmailRequired: 'メールアドレスを入れてください。',
  inviteErrorEmailInvalid:
    'メールアドレスの形に合いません。英数字などの ASCII の文字だけで、本人が Google に登録した綴りのまま入れてください。',
  // Google で招待した後のダイアログ。招待の URL はこの画面にだけ出る
  inviteUrlTitle: '招待の URL',
  inviteUrlLead:
    '招待しました。Banmen はメールを送りません。この招待の URL を本人に伝えてください。本人がこの URL を開き、招待したメールアドレスの Google アカウントでログインすると、招待を承諾して{workspace}に入れます。',
  inviteUrlLabel: '招待の URL',
  inviteCopy: 'コピー',
  inviteUrlCopied: '招待の URL をコピーしました',
  inviteCopyFailed: 'コピーできませんでした。URL を選んでコピーしてください。',
  // 続けて、メールアドレスを別の要素（等幅で、狭い幅では折り返す）で出す
  inviteUrlTell: '次のメールアドレスの Google アカウントでログインするよう伝えてください。',
  inviteUrlOnce:
    'この URL はこの画面を閉じると二度と出せません。期限は14日（{expires} まで）です。期限までに本人へ伝えてください。',
  inviteUrlReissue:
    'URL を失ったときや期限が切れたときは、同じメールアドレスで招待し直すと、新しい招待の URL が出ます（期限が切れた後は、{organization}の人数が上限なら招待し直せません）。招待し直すと（ほかの{leader}が招待し直したときも）、前の招待の URL は使えなくなります。',
  // 人数の上限の枠に、Google を選んでいるときだけ続けて出す。Google の招待の人数の判定はメールアドレスで見るので、
  // 招待の URL からログインを済ませた人（sub で数えられている）も、同じアドレスでは新しい人として断られる
  inviteLimitReachedGoogle:
    'Google の招待では、同じメールアドレスへの承諾待ちの招待がある人だけを、すでに数えられている人として扱います。招待の URL からログインを済ませた人を同じアドレスで招待するときも、上限の間は招待できません。',
  // Google の招待が書かれたか分からない失敗（通信の切れ、5xx）。書かれていても招待の URL は応答の本文にしか無いので、もう出せない
  inviteErrorUnknownGoogle:
    '招待できたか分かりません。承諾待ちに出ていても、招待の URL はもう出せません。もう一度招待すると新しい招待の URL が出て、前の URL は使えなくなります。',
  inviteDone: '{name} を招待しました',
  inviteLiveVerified: '確かめました: {name}',
  inviteLimitReached:
    '{organization}の人数が上限（{limit} 人）に達しているため、新しい人は招待できません。すでに{organization}にいる人は招待できます。上限を上げるには{admin}に相談してください。',
  inviteNotCountedAtLimit:
    'この人はまだ{organization}の人数に数えられていないため、上限に達している間は招待できません。',
  inviteErrorUserRequired: 'ユーザー名を入れてください。',
  inviteErrorVerifyAgain: 'ユーザー名を直したので、もう一度確かめてください。',
  inviteErrorUserNotFound: 'そのユーザー名の人が GitHub にいません。',
  inviteErrorNotUser:
    'GitHub の組織のアカウントなどで、個人のアカウントではありません。ログインできないので招待できません。',
  inviteErrorUserChanged: '確かめたあとに、ユーザー名の持ち主が変わりました。もう一度確かめてください。',
  inviteErrorAlreadyMember: 'この人は、もうこの{workspace}に所属しています。',
  inviteErrorAlreadyInvited: 'この人には、この{workspace}への承諾待ちの招待があります。',
  inviteErrorClosed: '終了した{workspace}には招待できません。画面を読み直しました。',
  inviteErrorForbidden: '招待できる権限がなくなっていました。画面を読み直しました。',
  inviteErrorTooMany: '確かめる回数が多すぎます。しばらく待ってから、もう一度試してください。',
  inviteErrorTooManyInvites: '招待する回数が多すぎます。しばらく待ってから、もう一度試してください。',
  inviteErrorGithubUnavailable: 'GitHub に届きませんでした。しばらくしてから、もう一度試してください。',
  inviteErrorUnreachable: 'サーバーに届きませんでした。',
  inviteErrorVerifyFailed: 'ユーザー名を確かめられませんでした。もう一度試してください。',
  inviteErrorFailed: '招待できませんでした。もう一度試してください。',
  // 自分用の{organization}（kind が personal）は1人だけで使う。招待の入口（「招待する」の節）の代わりに理由を出し、
  // 画面の状態がずれて 409 の personal_organization で断られたときも、再試行を促さない文言で伝える
  invitePersonalNote: '自分用の{organization}は自分だけで使うため、人を招待できません。',
  invitePersonalRefused:
    '自分用の{organization}は自分だけで使うため、人を招待できません。もう一度試しても招待できません。',
  // 招待の URL を開く画面（/invite）。組織の名前は、秘密を API に送る前なので出さない
  inviteTitle: '{app} への招待',
  inviteLead: '招待されたメールアドレスの Google アカウントでログインしてください。',
  inviteNote:
    'ボタンを押すまでログインを始めません。すでにログインしていても、Google のアカウントでログインし直します。',

  // 利用規約とプライバシーポリシー（/terms、/privacy。ログインしていなくても開ける）。
  // 法文の本体は src/lib/legal/ の Markdown に置き、辞書には見出し、リンク、案内の文だけを入れる（辞書は長い文の置き場ではない）
  termsTitle: '利用規約',
  privacyTitle: 'プライバシーポリシー',
  // 紙の上に出す改定日（版）。{date} は YYYY-MM-DD
  legalRevised: '改定日: {date}',
  // ログインと招待の画面の、両方のページへのリンクの組の名前（読み上げ）。招待の画面は、秘密を持つ画面から離れると秘密を消すので、
  // リンクを新しいタブで開く（読み上げの補足は markdownNewTab を使う）
  legalLinksLabel: '利用規約とプライバシーポリシー',
  // 規約とポリシーの画面の下の、もう一方のページと元の画面へのリンクの組の名前（読み上げ）
  legalPageLinksLabel: '関連するページ',
  // 本文の上に置く、元の画面へ戻る操作の組の名前（読み上げ）。下の組と名前を分ける
  legalExitLabel: '元の画面へ',
  // アプリの中から移ってきたときの「元の画面へ戻る」ボタン（履歴を戻る）と、直に開いたときの / へのリンク
  legalBack: '前の画面に戻る',
  legalOpenApp: '{app} を開く',

  // 同意の画面。版は API の値を画面が埋める。
  consentTitle: '同意の確認',
  consentLead: '{app} を使うには、利用規約とプライバシーポリシーを確認してください。',
  consentVersion: '版: {version}',
  consentCheckLabel: '利用規約とプライバシーポリシーを確認し、同意します',
  consentSubmit: '同意して進む',
  consentContinue: '進む',
  consentUpdated: '規約が更新されました。内容を確認し直してください。',
  consentSubmitting: '同意を記録しています',
  consentCurrent: '現在の版に同意しています。',
  consentRecordedAt: '同意した日時:',
  consentSubmitHint: '利用規約とプライバシーポリシーを確認し、チェックしてください。',
  consentLoadFailed: '同意の状態を読み込めませんでした。もう一度試してください。',
  consentRecordFailed: '同意を記録できませんでした。もう一度試してください。',
  // 前の版に同意した人が開いたときの「改めました」の案内（改めた文書の名前は termsTitle、privacyTitle、改定日は legalRevised を使う）。
  consentRevisedTerms: '利用規約が改められました',
  consentRevisedPrivacy: 'プライバシーポリシーが改められました',
  consentRevisedBoth: '利用規約とプライバシーポリシーが改められました',

  // テーマ
  themeLabel: 'テーマ',
  themeSimple: 'シンプル（自動）',
  themeSimpleLight: 'シンプル（ライト）',
  themeSimpleDark: 'シンプル（ダーク）',
  // テーマの説明。見本の design/kit.js の THEME_NOTE と同じ文（src/shared/theme.ts の themeNoteKeys）
  themeNoteSimple: '業務の道具として落ち着いた見た目。OS のライトとダークに合わせる',
  themeNoteSimpleLight: '業務の道具として落ち着いた見た目。いつも明るい地',
  themeNoteSimpleDark: '業務の道具として落ち着いた見た目。いつも暗い地',

  // お試しの期限（組織の管理の画面。期限の日付は運用者の一覧も使う）
  orgTrialTitle: 'お試し',
  orgTrialDesc: '継続して使うには、下のプランの節で定額プランを選んでください。',
  orgTrialEndsOn: '{datetime} ごろに止まります',
  orgTrialDaysLeft: '残り {days} 日',
  // 期限の当日（days_left が 0）。当日まで使えることを伝え、「残り 0 日」を終了済みに読ませない
  orgTrialLastDay: '今日までです',
  // 期限を過ぎた組織の印。管理者の画面（days_left が負。「残り -1 日」と出さない）と運用者の一覧が同じ文を使う
  trialExpired: 'お試しの期限を過ぎています',

  // プランの節（組織の管理の画面）。契約の語は運用者の画面と同じ（planTerms、operatorPlanNone）。
  // チーム用の組織の管理者は定額プランと支払いの周期を自分で変えられる（organization-plan-change）。個別の契約と追加容量は運用者が変える
  orgPlanTitle: 'プラン',
  orgPlanDesc: '今の契約と、人数と容量の上限です。',
  orgPlanLoadFailed: 'プランを読み込めませんでした',
  orgPlanRefreshFailed: 'プランを更新できませんでした。表示は前に読み込んだ値です。もう一度試してください。',
  orgPlanTermsLabel: '契約',
  orgPlanExtraLabel: '追加容量',
  // 追加容量の口数。{size} は1口の容量（GB）、{units} は口数
  orgPlanExtraUnits: '+{size} GB × {units} 口',
  orgPlanExtraNone: 'なし',
  orgPlanMemberLimitLabel: '人数の上限',
  orgPlanMemberLimit: '{count} 人',
  orgPlanQuotaLabel: '容量の上限',
  // 未契約の組織（契約の行が無い）。上限は運用者が組織を作ったときか「人数と容量の上限を変える」で決めた値
  orgPlanNoneNote: 'まだ契約していません。上限は運用者が決めた値です。',
  // 請求管理者の画面（BillingSummary）で、停止中の組織のときの案内（利用中は orgPlanContactExtra か orgPlanContactCustom）
  orgPlanContact: 'プラン、支払いの周期、追加容量を変えるときは、運用者に問い合わせてください。',
  // 組織の管理者のプランの節。定額プランは自分で変えられるので、運用者に頼むのは追加容量と個別の契約だけ
  orgPlanContactExtra: '追加容量を足すときと、51 人以上の個別の契約にするときは、運用者に問い合わせてください。',
  // 個別の契約（運用者と相談して決めた人数と容量）。管理者は定額プランへ変えられない（organization-plan-change は 409）
  orgPlanContactCustom: '個別の契約です。プラン、支払いの周期、追加容量を変えるときは、運用者に問い合わせてください。',
  // ベータの間は無料（docs/business.md の「基本プラン」）
  orgPlanBetaFree: 'ベータの間は、どのプランも無料です。',
  orgPlanChangeAction: 'プランを変える',
  orgPlanChangeTitle: 'プランを変える',
  // {terms} は今の契約（planTerms か operatorPlanNone）、{used} は人数、{limit} は人数の上限
  orgPlanChangeText: '今は{terms}で、人数 {used} 人（上限 {limit} 人）です。',
  // {storage} は添付ファイルと Wiki の合計、{quota} は今の容量の上限。合計は確認を開いてから読む
  orgPlanChangeStorage: '添付ファイルと Wiki の合計は {storage}（上限 {quota}）です。',
  orgPlanChangeStorageLoading: '添付ファイルと Wiki の合計を読み込んでいます。',
  orgPlanChangeHistoryNote: 'プランの変更は{organization}の変更の履歴に、あなたの操作として残ります。',
  billingPlanChangeHistoryNote: 'プランの変更は{organization}の変更の履歴に、請求管理者の操作として残ります。',
  billingPlanChangeUnavailable: 'プランを変えられませんでした。担当でなくなったか、組織が停止しています。',
  orgPlanChangeDone: 'プランを変えました',
  orgPlanChangeConflict:
    '契約の状態が変わっていたため、変えませんでした。今の契約を読み直したので、確かめてからもう一度選んでください。',
  // 管理者でなくなったか、組織が停止された（403、404）
  orgPlanChangeUnavailable: 'プランを変えられませんでした。管理者でなくなったか、組織が使えなくなっています。',
  orgPlanChangeStorageFailed:
    '添付ファイルと Wiki の合計を読み込めなかったため、容量の上限を超えるかを確かめられません。',
  // 確認を開いた後に、運用者が個別の契約にしていた
  orgPlanChangeCustom:
    '個別の契約になっていたため、変えませんでした。プランを変えるときは、運用者に問い合わせてください。',
  orgPlanChangeFailed: 'プランを変えられませんでした。もう一度試してください。',
  orgPlanChangeFailedUnknown:
    'プランを変えられませんでした。変わっていることもあるので、閉じた後のプランの節で確かめてからもう一度試してください。',
  // 請求のフラグがオンのとき（Stripe Checkout。Issue #1902）。確定すると Stripe の支払いの画面へ移り、支払いが済んだ後に契約へ反映する
  orgPlanCheckoutNote: 'お支払いは Stripe の画面で行います。支払いが済むと、プランが変わります。',
  orgPlanCheckoutHistoryNote:
    '支払いが済んだ後のプランの変更は、{organization}の変更の履歴に「Stripe」の操作として残ります。',
  orgPlanCheckoutSubmit: 'お支払いへ進む',
  orgPlanCheckoutMoving: '支払いの画面へ移っています',
  orgPlanCheckoutFailed: '支払いの画面を開けませんでした。もう一度試してください。',
  orgPlanCheckoutRateLimited: '短い間に試しすぎました。少し待ってからもう一度試してください。',
  // 支払いが済んだときにお試しが終わる（契約を直接書くときの operatorPlanTrialNote の代わり）
  orgPlanCheckoutTrialNote: '支払いが済むと、お試しは終わり、期限で止まらなくなります。',
  // 請求を始めているが、支払いの画面をまだ出せない（設定が揃っていない。409 の checkout_required）
  orgPlanCheckoutRequired: '今はプランを変えられません。時間をおいてもう一度試してください。',
  // 支払いの画面から戻ったとき（?checkout=success と ?checkout=cancel）
  orgPlanCheckoutSuccess: '支払いを受け付けました。反映まで少し時間がかかることがあります',
  orgPlanCheckoutCancel: '支払いを取りやめました',
  // サブスクリプションを持つ組織（409 の subscription_exists）。支払いの管理の画面（Stripe のカスタマーポータル）の入口は #1903
  orgPlanCheckoutExists: 'プランの変更は支払いの管理の画面で行います',
  // サブスクリプションを持つ組織で、組織の管理者用のポータルの設定が無いとき。請求管理者は支払いの管理の画面でプランも変えられる（#1903）
  orgPlanAskBillingAdmin: 'プランの変更は請求管理者に頼んでください。',
  // 自分用の組織。プランはパーソナルに固定で、運用者も変えない（organization-plan-update は 409）。追加容量だけは足せる（docs/business.md の「追加容量」）
  orgPlanPersonalNote: '自分用の{organization}は、人数が本人1人のパーソナルに決まっています。',
  orgPlanContactPersonal: '容量を足すときは、運用者に問い合わせてください。',

  // ワークスペースを終了する、再開する（組織の管理とワークスペースの設定。API の操作の名前は workspace-close と workspace-reopen のまま）。
  // {workspace} は、辞書の言葉を画面が渡す。{name} はワークスペースの名前
  workspaceActionsHeader: '操作',
  workspaceStateTitle: '{workspace}の利用状態',
  workspaceStateDesc: '終了中も閲覧できます。更新と外部サービスとの同期は止まります。',
  workspaceStateRefreshFailed: '利用状態を読み直せませんでした。最新の状態を確かめてから操作してください。',
  workspaceCloseDraft: '書きかけの設定を保存するか、入力内容を元に戻してから終了してください。',
  workspaceCloseAction: '終了する',
  workspaceReopenAction: '再開する',
  workspaceCloseLabel: '「{name}」を終了する',
  workspaceReopenLabel: '「{name}」を再開する',
  workspaceCloseTitle: '「{name}」を終了しますか？',
  workspaceCloseText:
    '終了すると読み取り専用になり、中の書き込みと外部サービスとの同期が止まります。再開はこの画面から行えます。',
  workspaceClosing: '終了しています',
  workspaceReopening: '再開しています',
  workspaceClosed: '{workspace}を終了しました',
  workspaceReopened: '{workspace}を再開しました',
  workspaceCloseFailed: '{workspace}を終了できませんでした。もう一度試してください。',
  workspaceReopenFailed: '{workspace}を再開できませんでした。もう一度試してください。',
  // 再開が人数の上限で断られた（409 の member_limit_reached）。組織の管理の表の上のコールアウトに出して残す。
  // {name} は再開しようとした{workspace}の名前、{adding} は再開で新しく人数に数えられる人、{used} は今の人数、{limit} は人数の上限、
  // {adminPage} は組織の管理の画面の名前（pageOrgAdmin）、{users} はその中のユーザーの節の名前（userSectionTitle）。
  // 数と「人」の間は不可分の空白（U+00A0）で、折り返しで割れない。
  // 閉じた{workspace}の招待は取り消せないので、対処は上限の見直し（運用者に問い合わせる）と、ほかのユーザーの無効化
  workspaceReopenMemberLimit:
    '「{name}」は再開できません。閉じている間は数えていなかった承諾待ちの招待の {adding} 人が{organization}の人数に加わり、今の {used} 人と合わせて上限の {limit} 人を超えます。上限の見直しは運用者に問い合わせてください。または、{adminPage}の「{users}」で、ほかのユーザーを無効にして人数を減らしてください。無効にした人はすべての{workspace}から外れ、有効に戻しても所属は戻りません。',
  // 上の文言の、数が読めない応答（details が無いか不正）の版。数は出さず、対処は同じ
  workspaceReopenMemberLimitUnknown:
    '「{name}」は再開できません。閉じている間は数えていなかった承諾待ちの招待を含めると、{organization}の人数が上限を超えます。上限の見直しは運用者に問い合わせてください。または、{adminPage}の「{users}」で、ほかのユーザーを無効にして人数を減らしてください。無効にした人はすべての{workspace}から外れ、有効に戻しても所属は戻りません。',
  // 別の画面で先に操作されていた（409）。終了した状態か再開した状態かは言い切らず、読み直した一覧を見てもらう
  workspaceStateChanged: '「{name}」の状態が変わっていました。画面で状態を確かめてください',
  // 見つからない、または操作できない（404、403）
  workspaceUnavailable:
    '「{name}」を操作できませんでした。見つからないか、操作できない状態です。画面で状態を確かめてください',
  workspaceListRefreshFailed: '{workspace}の一覧を更新できませんでした',
  workspaceListLoadFailed: '{workspace}の一覧を読み込めませんでした',

  workspaceDeleteTitle: '{workspace}の削除',
  workspaceDeleteDescription: '削除した{workspace}は開けなくなり、再開もできません。',
  workspaceDeleteNeedsClosed: '削除するには、先にこの{workspace}を終了してください。',
  workspaceDeleteCloseLink: '利用状態へ移動',
  workspaceDeleteAction: '削除する',
  workspaceDeleteConfirm: '「{name}」を削除しますか？',
  workspaceDeleteWarning: '削除すると、この{workspace}と中のデータは開けなくなります。削除は取り消せません。',
  workspaceDeleteStorageWarning:
    '添付ファイルと Wiki は引き続き容量に含まれます。削除した{workspace}内では個別に消せなくなるため、容量を空けたい場合は、{workspace}を再開し、不要な添付ファイルと Wiki ページを先に削除してください。削除した Wiki ページは30日間、容量に含まれます。',
  workspaceDeleteName: '{workspace}名',
  workspaceDeleteNameHint: '確認のため「{name}」と入力してください。',
  workspaceDeleteNameMismatch: '入力が{workspace}名と一致していません。',
  workspaceDeleting: '削除しています',
  workspaceDeleted: '{workspace}を削除しました',
  workspaceDeleteFailed: '{workspace}を削除できませんでした。もう一度試してください。',
  workspaceDeleteUnavailable: '{workspace}が見つからないか、削除する権限がありません。',
  workspaceDeleteNameChanged: '{workspace}の名前が変わりました。新しい名前を入力してください。',

  // 組織のユーザー（組織の管理の画面の「ユーザー」の節。API の操作は user-list、user-admin-update、user-disable、user-enable）。
  // {admin}、{organization}、{workspace}、{task} は、辞書の言葉を画面が渡す。{name} はユーザーの名前
  userSectionTitle: 'ユーザー',
  userSectionDesc:
    '{admin}は他のユーザーを{admin}に指名でき、解除もできます。最後の{admin}は解除できません。無効にした人は{organization}に入れず、すべての{workspace}から外れます。名前と完了の記録は残ります。',
  userTally: 'ユーザー',
  userListLabel: '{organization}のユーザーの一覧',
  userWorkspaceCountHeader: '所属',
  userLastSeenHeader: '最後に入った日',
  userActionsHeader: '操作',
  userNeverSeen: '—',
  // 「—」に添える、読み上げだけの文
  userNeverSeenText: 'まだ入っていません',
  // 無効の人の押せない管理者の切り替えの理由（読み上げだけ）
  userAdminToggleDisabledNote: '無効の人は{admin}に指名できません',
  userDisabledChip: '無効',
  userAdminToggleLabel: '{name}を{admin}にする',
  userDisableAction: '無効にする',
  userEnableAction: '有効に戻す',
  userDisableLabel: '{name}を無効にする',
  userEnableLabel: '{name}を有効に戻す',
  userDisableTitle: '{name}を無効にしますか？',
  userDisableText:
    '{name}はこの{organization}に入れなくなります。すべての{workspace}から外れ、担当していた未完了の{task}は担当なしに戻り、承諾待ちの招待は取り消します。完了の記録は残ります。',
  userDisableAdminNote: '{admin}の指名も解除します。',
  userDisableEnableNote:
    '有効に戻しても所属と{admin}の指名は戻りません。もう一度使ってもらうには、{workspace}に招待し直してください。',
  // 自分の管理者を解除する前の確認。解除すると、この画面（組織の管理）を開けなくなる
  userRevokeSelfTitle: '自分の{admin}を解除しますか？',
  userRevokeSelfText:
    '解除すると、この画面を開けなくなります。{admin}に戻るには、ほかの{admin}に指名し直してもらいます。',
  userRevokeSelfConfirm: '解除する',
  userDesignated: '{name}を{admin}に指名しました',
  userRevoked: '{name}の{admin}を解除しました',
  userDisabled: '{name}を無効にしました',
  userEnabled: '{name}を有効に戻しました。入るには{workspace}への招待が要ります',
  userWorking: 'ユーザーを変更しています',
  // 409 の conflict の理由ごと（details.reason）と、そのほかの失敗。どれも一覧を読み直す
  userErrorLastAdmin: '最後の{admin}は解除も無効にもできません。先にほかの人を{admin}に指名してください',
  userErrorSelf: '自分は無効にできません',
  userErrorDisabled: '無効の人は{admin}に指名できません。先に有効に戻してください',
  // 自分用の{organization}（kind が personal）は{admin}が本人1人だけ。節に理由を出し、切り替えは押せなくする。
  // 画面の状態がずれて 409 の personal_organization で断られたときも、再試行を促さない文言で伝える
  userAdminPersonalNote:
    '自分用の{organization}は自分だけで使うため、{admin}を増やしたり外したりできません。あなたが{admin}のままです。',
  userAdminToggleDisabledPersonalNote: '自分用の{organization}では、{admin}の指名と解除はできません',
  userErrorPersonalOrganization: '自分用の{organization}では、{admin}の指名と解除はできません',
  userErrorMemberLimit:
    '{organization}の人数が上限に達しているため、{name}を{admin}に指名できません。上限を上げるには運用者に相談してください',
  // 有効に戻すのが人数の上限で断られた（409 の member_limit_reached）。表の上のコールアウトに出して残す。
  // {name} は有効に戻そうとした人の名前、{adding} は有効に戻すと新しく人数に数えられる人、{used} は今の人数、{limit} は人数の上限、
  // {organization}、{workspace}、{leader} は辞書の言葉。
  // 数と「人」の間は不可分の空白（U+00A0）で、折り返しで割れない。
  // 無効の間に招待し直した承諾待ちの招待は、有効に戻すまで数えていなかった。招待は残してあるので、対処は上限の見直し（運用者に問い合わせる）と、
  // ほかのユーザーの無効化に加え、{leader}にその人への承諾待ちの招待を取り消してもらうこと（招待を取り消せるのは{leader}）
  userEnableMemberLimit:
    '{name}を有効に戻せません。無効の間に招待し直した承諾待ちの招待の {adding} 人が{organization}の人数に加わり、今の {used} 人と合わせて上限の {limit} 人を超えます。上限の見直しは運用者に問い合わせてください。または、ほかのユーザーを無効にして人数を減らすか、{workspace}の{leader}に{name}への承諾待ちの招待を取り消してもらってください。',
  // 上の文言の、数が読めない応答（details が無いか不正）の版。数は出さず、対処は同じ
  userEnableMemberLimitUnknown:
    '{name}を有効に戻せません。無効の間に招待し直した承諾待ちの招待を含めると、{organization}の人数が上限を超えます。上限の見直しは運用者に問い合わせてください。または、ほかのユーザーを無効にして人数を減らすか、{workspace}の{leader}に{name}への承諾待ちの招待を取り消してもらってください。',
  userErrorChanged: '{name}の状態が先に変わっていました。一覧を読み直しました',
  userErrorNotFound: '{name}が見つかりませんでした。一覧を読み直しました',
  userErrorForbidden: 'この操作ができるのは{admin}だけです。画面を読み直しました',
  userErrorUnreachable: 'サーバーに届きませんでした',
  userUpdateFailed: '{name}を変更できませんでした。もう一度試してください',
  userListRefreshFailed: 'ユーザーの一覧を更新できませんでした',
  userListLoadFailed: 'ユーザーの一覧を読み込めませんでした',

  // 組織の休日（組織の管理の画面）。{workspace} と {capacity} は、辞書の言葉を画面が渡す。
  // {date} は休日の日付（YYYY-MM-DD）、{line} は貼り付けた行の番号、{text} はその行、{max} は上限
  holidaysTitle: '組織の休日',
  holidaysDesc: '祝日など、すべての{workspace}に効く休日。日付の一覧を貼り付けて、まとめて登録できます。',
  holidayPasteLabel: '貼り付けて登録',
  holidayPastePlaceholder: '2027-02-11 建国記念の日\n2027-02-23 天皇誕生日',
  holidayPasteHint:
    '1行に1日。日付（2026-11-03 か 2026/11/3、2000〜2099 年）のあとに、空白、タブ、カンマで区切って名前を書けます。表計算から写した行は、名前より後の列を読みません。登録済みの日付は飛ばします。',
  holidaySubmit: '登録する',
  holidaySubmitting: '登録しています',
  holidayAdded: '{added} 日を登録しました',
  holidayAddedWithSkipped: '{added} 日を登録しました（{skipped} 日は登録済み）',
  holidayNothingToAdd: '登録できる行がありません。1行に1日、日付から書いてください。',
  holidayTooMany: '登録できる行が {count} 日あります。1回に登録できるのは {max} 日までです。分けて登録してください。',
  holidayAddFailed: '登録できませんでした。もう一度試してください。',
  // 画面の解析と API の検証は同じ決まりなので、ふつうは起きない（400）
  holidayAddRejected: '登録できない行がありました。日付と名前を確かめてください。',
  holidayProblemsLabel: '登録しない行',
  // 理由の要約。読み上げ（role="alert"）にはこの文だけを入れ、行ごとの理由は入れない
  holidayProblemsSummary: '{count} 行を登録しません。直して、もう一度「登録する」を押してください。',
  // 理由の一覧に出しきれない行の数
  holidayProblemsMore: 'ほか {count} 行',
  holidayProblemLine: '{line} 行目「{text}」: {reason}',
  holidayProblemInvalidDate: '日付の形ではありません（2026-11-03 か 2026/11/3）',
  holidayProblemNoSuchDate: '暦に無い日付です',
  holidayProblemOutOfRange: '{first}〜{last} 年の日付だけを登録できます',
  holidayProblemTooLong: '名前は {max} 字までです',
  holidayProblemInvalidCharacter: '名前に使えない文字（制御文字、ゼロ幅のスペースなど）が含まれています',
  holidayProblemDuplicate: '同じ日付が前の行にあります',
  holidayListLabel: '登録した休日',
  holidayEmptyTitle: 'まだ休日がありません',
  holidayEmptyText: '登録した日は、{capacity}の計算で全員が稼働しない日になります。',
  holidayDeleteLabel: '{date} を消す',
  holidayDeleting: '消しています',
  holidayDeleted: '{date} を消しました',
  holidayDeletedWithName: '{date}（{name}）を消しました',
  // 別の画面で先に消されていた（404）
  holidayAlreadyDeleted: '{date} は見つかりませんでした。一覧を確かめてください',
  holidayDeleteFailed: '{date} を消せませんでした。もう一度試してください。',
  holidayListLoadFailed: '休日の一覧を読み込めませんでした',
  holidayListRefreshFailed: '休日の一覧を更新できませんでした',

  sourcePayloadSettingTitle: '取り込み元の応答の保存',
  sourcePayloadSettingDesc: '取り込み元の応答（本文とラベルを含む）を保存するか選びます。',
  sourcePayloadSettingLabel: '応答の保存',
  sourcePayloadSettingOn: '保存する',
  sourcePayloadSettingOff: '保存しない',
  sourcePayloadSettingOnHint: '次に同期した項目から保存します。さかのぼって取り直しません。',
  sourcePayloadSettingOffHint:
    '「保存しない」に切り替えて保存すると、次の定期処理で保存済みの応答の消去を始めます。保存する設定に戻しても、消去は取り消せません。',
  sourcePayloadSettingSave: '設定を保存する',
  sourcePayloadSettingUnchanged: '保存済みの設定から変更されていません。',
  sourcePayloadSettingSaving: '保存しています',
  sourcePayloadSettingSaved: '設定を保存しました',
  sourcePayloadSettingSaveFailed: '設定の保存を確認できませんでした。もう一度試してください。',
  sourcePayloadSettingUnavailable: 'この組織の設定を変更できません。画面を開き直してください。',
  sourcePayloadSettingLoadFailed: '保存設定を読み込めませんでした',
  sourcePayloadSettingRefreshFailed: '保存設定を更新できませんでした',

  // 組織の変更の履歴（組織の管理の画面）。{organization}、{admin}、{workspace}、{member} は、辞書の言葉を画面が渡す。
  // 内容の文は organization-history の種類ごとに1つ。{name} は人か組織かワークスペースの名前、{date} は消す予定日（YYYY-MM-DD）
  orgHistoryTitle: '変更の履歴',
  orgHistoryDesc:
    '{admin}の指名、運用者と請求管理者の操作、{workspace}の作成・終了・削除など、{organization}の単位の変更を新しい順に出します。{workspace}の中の変更（{member}の所属など）は出しません。',
  orgHistoryListLabel: '{organization}の変更の履歴',
  orgHistoryColumnAt: '日時',
  orgHistoryColumnActor: 'した人',
  orgHistoryColumnEvent: '内容',
  orgHistoryActorOperator: '運用者',
  orgHistoryActorBillingAdmin: '請求管理者',
  orgHistoryActorStripe: 'Stripe',
  orgHistoryActorSystem: '自動の処理',
  // 人の行が無い（まとめて消えた）か、まだ名前の分からない人
  orgHistoryUnknownPerson: '名前の分からない人',
  orgHistoryOrganizationCreated: '{organization}「{name}」を作りました',
  orgHistoryOrganizationCreatedNoName: '{organization}を作りました',
  orgHistoryOrganizationSuspended: '{organization}を停止しました（消す予定日 {date}）',
  orgHistoryOrganizationSuspendedTemporary: '{organization}を一時的に停止しました',
  orgHistoryOrganizationResumed: '{organization}を再開しました',
  orgHistorySuspensionChanged: '停止の理由を解約に切り替えました（消す予定日 {date}）',
  orgHistorySuspensionChangedTemporary: '停止の理由を一時的な停止に切り替えました',
  orgHistoryOrganizationSettingsChanged: '{organization}の設定を変更しました',
  orgHistoryMemberLimitChange: '人数の上限を {from}\u00a0人から {to}\u00a0人に',
  orgHistoryAttachmentQuotaChange: '添付ファイルの上限を {from} から {to} に',
  orgHistoryQuotaChanged: '{changes}変えました',
  // {from} と {to} は契約（planTerms）
  orgHistoryPlanChanged: 'プランを{from}から{to}に変更しました',
  orgHistoryPlanStarted: 'プランを{to}にしました',
  orgHistoryAdminDesignated: '{name}を{admin}に指名しました',
  // メールアドレスで指名し、本人がまだログインしていない（名前はメールアドレスなので出さない）
  orgHistoryAdminDesignatedByEmail: 'メールアドレスで指定した人を{admin}に指名しました',
  orgHistoryAdminLoginLinked: '{name}がログインし、{admin}の指名を受けました',
  orgHistoryAdminDesignationMerged: '指名の URL で、{name}を{admin}にしました',
  // 運用者が管理者を指名し直したときに、まだログインしていない前の指名を取り消した。メールアドレスで待っていた人は名前が分からない
  orgHistoryAdminDesignationRemoved: '{name}への{admin}の指名を取り消しました',
  orgHistoryAdminDesignationRemovedNoName: 'メールアドレスで指定した人への{admin}の指名を取り消しました',
  orgHistoryAdminRevoked: '{name}の{admin}を解除しました',
  orgHistoryUserDisabled: '{name}を無効にしました',
  orgHistoryUserEnabled: '{name}を有効に戻しました',
  orgHistoryWorkspaceCreated: '{workspace}「{name}」を作りました',
  orgHistoryWorkspaceCreatedNoName: '{workspace}を作りました',
  orgHistoryWorkspaceClosed: '{workspace}「{name}」を終了しました',
  orgHistoryWorkspaceReopened: '{workspace}「{name}」を再開しました',
  orgHistoryWorkspaceDeleted: '{workspace}「{name}」を削除しました',
  // ワークスペースの行が無く、名前の分からない終了、再開、削除
  orgHistoryWorkspaceClosedNoName: '{workspace}を終了しました',
  orgHistoryWorkspaceReopenedNoName: '{workspace}を再開しました',
  orgHistoryWorkspaceDeletedNoName: '{workspace}を削除しました',
  // 依頼先の名簿。名前は記録に残っている場合だけ添える
  orgHistoryDelegateeCreated: '依頼先「{name}」を追加しました',
  orgHistoryDelegateeCreatedNoName: '依頼先を追加しました',
  orgHistoryDelegateeRenamed: '依頼先の名前を「{name}」に変更しました',
  orgHistoryDelegateeRenamedNoName: '依頼先の名前を変更しました',
  orgHistoryDelegateeDeleted: '依頼先を削除しました',
  // 知らない組（entity_type と action）
  orgHistoryOther: '{organization}を変更しました',
  orgHistoryEmptyTitle: 'まだ変更の履歴がありません',
  orgHistoryEmptyText: '{admin}の指名や{workspace}の作成をすると、ここに残ります。',
  orgHistoryMore: '古い履歴を読む',
  // 「古い履歴を読む」で足した件数。読み上げに伝える
  orgHistoryLoadedMore: '{count} 件を読みました',
  orgHistoryMoreFailed: '続きを読み込めませんでした。もう一度試してください。',
  // 「古い履歴を読む」で最後まで読んだ（ボタンが消えるので、ここへフォーカスを移す）
  orgHistoryEnd: 'これより前の履歴はありません',
  orgHistoryLoadFailed: '変更の履歴を読み込めませんでした',
  orgHistoryRefreshFailed: '変更の履歴を更新できませんでした',

  // 終了したワークスペースの帯（ワークスペースの中の全画面）。{date} は終了した日、{page} は設定の画面の名前
  workspaceClosedBanner: '{date} に終了しました。読み取り専用です。',
  workspaceClosedBannerLink: '{page}で再開する',

  // タスクの詳細の引き出し
  drawerOpenMode: '開き方',
  drawerSide: '横',
  drawerCenter: '真ん中',
  drawerPage: 'ページ全体',
  // ショートカットの名前。`g` の次のキーで画面へ移る（g b、g s、g t）、`c` で空の行へ移る
  shortcutGo: '{screen}へ移る',
  shortcutNewTask: '{task}を書く',
  // メニューの項目の説明（読み上げ）。{first} を押した次に {next} を押すと移る
  shortcutGoHint: 'ショートカット: {first} を押してから {next} を押す',
  // ショートカットの一覧（? で開くダイアログ）。見出しの「この画面」は今の画面だけで効くキー、「どの画面でも」は全体で効くキー
  shortcutHelp: 'ショートカットの一覧',
  shortcutHelpScreen: 'この画面',
  shortcutHelpGlobal: 'どの画面でも',
  drawerTab: '新しいタブ',
  drawerTabBlocked: '新しいタブを開けませんでした',
  // 上の帯の前後のボタン。{task} は一覧の前後に並ぶ行の呼び名。キーボードは [ と ]
  drawerSteps: '前後の{task}',
  drawerPrev: '前の{task}',
  drawerNext: '次の{task}',
  // ボタンの title。キーを添える（読み上げの名前は変えない）。端で押せないときは、その理由
  drawerPrevTitle: '前の{task}（[）',
  drawerNextTitle: '次の{task}（]）',
  // 前後のボタンで移った先を読み上げる文。{title} は移った先のタイトル
  drawerMoved: '{task}「{title}」に移りました',
  drawerAtFirst: '先頭です',
  drawerAtLast: '最後です',
  // ストーリーの引き出しから親（エピック）を移した知らせ
  storyParentMoved: '{story}の親を移しました',
  taskImportedChip: '取り込んだ{task}',
  taskDrawerLoadFailed: 'この{task}を読み込めませんでした。もう一度試してください。',
  // タイトルとリンクの値のボタンの、読み上げに添える文（押すと入力欄になる）
  taskTitleEditHint: '（押して{task}のタイトルを直す）',
  linkEditHint: '（押してリンクを直す）',
  linkAdd: 'リンクを足す',
  linkEdit: 'リンクを直す',
  editSave: '保存',
  editCancel: '取り消し',
  // 自動保存の欄で、保存できなかった書きかけをもう一度送る
  editRetry: 'もう一度保存する',
  // 描いた本文の横の、押せるボタンの読み上げの名前（押すと書く欄になる）
  bodyEditLabel: '{field}を書く',
  // 書き始めてからほかの人が先に同じ欄を直した。書いた分は欄に残る
  taskFieldStale:
    'ほかの人が先に直しました。今の内容は「{current}」です。書いた内容は残してあります。続けて書くと、書いた内容で上書きします。',
  bodyEmpty: 'まだ書かれていません。',
  bodyEditHint: 'Markdown で書けます。見出しは # が小見出しの大きさから始まります。',
  dueClear: 'クリア',
  startClear: 'クリア',
  // 開始日の「クリア」の読み上げの名前。期日の「クリア」と並んでも見分けられる（見える文字を含む）
  startClearLabel: '{start}をクリア',
  // 完了したタスクのポイントは直せない（スプリントの集計が、完了の記録の値を使うため）
  taskPointsLocked: '{done}した{task}の{points}は直せません',
  // 取り込んだタスクは、タイトルとリンクを直せず、削除でなくアーカイブで外す（取り込み元のキーと期限は、取り込みの Issue で足す）
  taskImportedNote: '取り込んだ{task}のタイトルは、ここでは直せません',
  taskImportedLocked: '取り込んだ{task}のタイトルとリンクは直せません。',
  taskImportedNoDelete: '取り込んだ{task}は削除せず、{archive}へ移して外します。',
  taskSaveRaced:
    'ほかの人が同時に直したため、保存できませんでした。最新の内容を読み直したので、もう一度試してください。',
  taskSaved: '保存しました',
  taskSaving: '保存しています',
  taskSaveFailed: '保存できませんでした。もう一度試してください。',
  taskSaveConflict: 'この{task}は{done}になっているため、{points}は直せません。',
  taskBadRequest: '入力を受け付けられませんでした。内容を確かめて、もう一度試してください。',
  // バックログの行の属性のチップ（ポイントと担当。押すと値の一覧が開く）
  attrChipLabel: '{attr}: {value}',
  attrChipUnset: '未設定',
  attrMenuLabel: '{attr}を選ぶ',
  // 候補を文字で絞る選択の窓（ボードのカードの担当）。絞り込みの欄の名前と、当たる候補が無いときの文
  attrSearchLabel: '{attr}を探す',
  attrSearchEmpty: '当たる候補はありません',
  // 担当の選択の窓の先頭の項目。押すと自分を担当にする
  assignToMe: '自分に割り当てる',
  // ボードのカードの題の横の鉛筆（押すと題をその場で書き換える）。完了したカードは押せない
  cardTitleEditLabel: 'タイトルを直す: {title}',
  cardTitleDone: 'この{task}は{done}になっているため、タイトルは直せません。',
  cardTitleImported: '取り込んだ{task}のタイトルは直せません。',
  // ボードのカードの「⋯」の項目（#1500）。列を選ぶダイアログ、親を選ぶダイアログ（バックログの「親を移す」と同じ部品）、リンクのコピー
  cardColumnChange: '{column}を変更',
  cardColumnChangeTitle: '「{title}」の{column}を変更',
  cardColumnChangeField: '移す先の{column}',
  cardColumnChangeHint: '選んだ{column}の末尾に置きます。{done}の{column}を選ぶと、この{task}を{done}にします。',
  cardColumnChangeSubmit: '移す',
  cardColumnDone: 'この{task}は{done}になっているため、{column}は変えられません。',
  cardParentChange: '親を変更',
  cardParentDone: 'この{task}は{done}になっているため、親は変えられません。',
  // 完了を戻せるカードにだけ、上の2つの理由の後ろに足す（戻せないカードでは行き止まりの案内になるため）
  cardReopenFirst: '先に{done}を戻してください。',
  cardParentLoading: '親の候補を読み込んでいます',
  cardParentChoicesFailed: '親の候補を読み込めませんでした。もう一度お試しください',
  cardParentNoChoices: '親にできる{story}がありません。{backlog}で{story}を作ってから選んでください',
  cardLinkCopy: 'リンクをコピー',
  cardLinkCopied: '「{title}」のリンクをコピーしました',
  cardLinkCopyFailed: 'リンクをコピーできませんでした',
  pointsValue: '{value} pt',
  // 担当の選択（引き出しと起票のダイアログ）。候補は、そのワークスペースに今所属している人
  assigneeCandidatesFailed: '{assignee}の候補を読み込めませんでした',
  assigneeNotMember: '選んだ人は、もうこの{workspace}に所属していません。{assignee}を選び直してください',
  // 完了したタスクの担当は替えない（完了の記録が、完了した時点の担当を使うため）
  taskAssigneeLocked: '{done}した{task}の{assignee}は替えられません',
  taskAssigneeDone: 'この{task}は{done}になっているため、{assignee}は替えられません。',
  // バックログの行の依頼先のチップ（自分用の組織だけ。付いた行にだけ出す）と、絞り込みの「なし」
  delegateeClear: '{delegatee}を外す',
  delegateesLoadFailed: '{delegatee}の名簿を読み込めませんでした。再読み込みすると、もう一度読みます',
  delegateeGone: '選んだ人は{delegatee}の名簿から削除されています。選び直してください',
  taskDelegateeDone: 'この{task}は{done}になっているため、{delegatee}は替えられません。',
  taskReadOnly: '終了した{workspace}の{task}は、読み取りだけできます',
  // 書きかけがあるまま閉じる（か別のタスクへ移る）ときの確認
  discardTitle: '書きかけを捨てますか',
  discardText: '保存していない変更があります。捨てると元に戻せません。',
  discardKeep: '書き続ける',
  discardConfirm: '捨てる',
  // 削除
  taskDelete: 'この{task}を削除する',
  taskDeleteWho: '削除できるのは作った人と{leader}です。',
  taskDeleteText: '「{title}」を削除します。削除したものは画面から消え、この版では戻せません。',
  taskDeleteHint: '完了の記録は残ります。',
  taskDeleteConfirm: '削除する',
  taskDeleteCancel: 'やめる',
  taskDeleting: '削除しています',
  taskDeleted: '{task}「{title}」を削除しました',
  taskDeleteFailed: '削除できませんでした。もう一度試してください。',
  taskDeleteForbidden: '作った人と{leader}だけが削除できます',
  // 削除や取り消しは通ったが、一覧の読み直しが失敗した
  taskListReloadFailed: '画面を読み直せませんでした。ページを開き直してください。',
  // 行とカードの「⋯」から消した後と戻した後の読み直しが失敗した。画面に「もう一度試す」と並べて残す印（トーストだけで伝えない）。
  // 何が済んだかを先に言う。taskListStaleReloadFailed は、断られた後の読み直し（何も変えていない）
  taskSavedReloadFailed: '保存しましたが、画面を読み直せませんでした。もう一度試してください。',
  taskDeletedReloadFailed: '{task}は削除しましたが、画面を読み直せませんでした。もう一度試してください。',
  taskRestoredReloadFailed: '{task}は戻しましたが、画面を読み直せませんでした。もう一度試してください。',
  taskListStaleReloadFailed: '画面を読み直せませんでした。もう一度試してください。',
  // 削除の取り消し（task-restore）。削除のトーストの「取り消す」から呼ぶ
  taskRestoreAction: '取り消す',
  taskRestoreActionLabel: '{action}: {title}',
  taskRestored: '{task}を戻しました',
  taskRestoredClearedToBacklog:
    '{task}を戻しました。{fields}は、削除の間に変わったため外しました。{sprint}には戻らず、{backlog}にあります',
  taskRestoredToBacklog: '{task}を戻しました。{sprint}には戻らず、{backlog}にあります',
  taskRestoreFailed: '取り消せませんでした',
  taskRestoreRetry: '取り消せませんでした。通信を確かめて、もう一度試してください',
  taskRestoredCleared: '{task}を戻しました。{fields}は、削除の間に変わったため外しました',
  taskRestoreForbidden: '削除した人と、作った人と{leader}だけが取り消せます',
  taskRestoreGone: '取り消せませんでした。ほかの画面で変わったため、一覧を読み直します',
  taskRestoreParentCompleted: '親の{story}が{done}しているため、戻せませんでした',
  taskRestoreSprintClosed: '親の{story}が終了したか削除した{sprint}に入っているため、戻せませんでした',
  // エピックとストーリーの削除（ダイアログの下のボタンと、配下の扱いを選ぶ確認。TreeDeleteDialog）。
  // 削除できる人、確認の本文と結び、送っている間、失敗の文はタスクの削除と同じ言葉を使う
  epicDelete: 'この{epic}を削除する',
  storyDelete: 'この{story}を削除する',
  epicDeleteTitle: '{epic}を削除する',
  storyDeleteTitle: '{story}を削除する',
  treeDeleteChildren: '配下の扱い',
  treeDeleteKeep: '配下を親なしで残す',
  treeDeleteAll: '配下もまとめて削除する',
  // 言葉と数、数と「件」の間は改行させない空白（U+00A0）
  epicDeleteKeepHint:
    '{story} {stories} 件は親なしの{story}として末尾へ移り、その下の{task} {tasks} 件は{story}の下のままです。{category}は{epic}の{category}を写します。',
  epicDeleteAllHint:
    '{story} {stories} 件と{task} {tasks} 件を削除します。取り込んだ{task}は削除せず、{archive}へ移します。',
  storyDeleteKeepHint:
    '{task} {tasks} 件は親なしの{task}として末尾へ移ります。{category}は{story}の{category}を写します。',
  storyDeleteAllHint: '{task} {tasks} 件を削除します。取り込んだ{task}は削除せず、{archive}へ移します。',
  treeDeleteClearedKeep:
    '{done}した{epic}は、配下の{story}を親なしで残して削除できません。「配下もまとめて削除する」を選ぶか、先に{epic}の{done}を取り消してください。',
  treeDeleteClearedKeepAsk:
    '{done}した{epic}は、配下の{story}を親なしで残して削除できません。{requester}か{leader}に、{epic}の{done}を取り消してもらってください。',
  treeDeleteAllLeaderOnly: '配下に他の人が作ったものがあるため、まとめて削除できるのは{leader}だけです。',
  // 種類を変える（ConvertKindDialog。引き出しと行の「⋯」から開く）。
  convertKind: '種類を変える',
  convertKindTitle: '「{title}」の種類を変える',
  convertKindField: '変える先',
  convertKindHint: '作り直すので、URL が変わります。変える前の URL を開くと、変えた先へ案内します。',
  convertKindSameLevelHint: 'ID、URL、お気に入りはそのままです。変更履歴に種類が残ります。',
  convertKindSubmit: '変える',
  convertKindSubmitting: '変えています',
  convertKindDone: '{from}を{to}に変えました',
  convertKindChanged: '別の人が先に変えていました。変えた先を開きます',
  convertKindCarried: '引き継ぐもの',
  convertKindCarriedValue: '題、本文、{start}、{due}、リンク、{requester}、{category}',
  convertKindLost: '引き継がれないもの',
  convertKindLostTask: '{points}、{assignee}、{delegatee}、{repository}、{todayMark}の印',
  convertKindLostStory: '受け入れ条件の欄（本文の末尾に写すので、内容は残ります）',
  convertKindLostEpic: '報酬の段階と依頼主',
  convertKindLostNone: 'ありません',
  convertKindNewTask: '{task}は未着手で、{points}と{assignee}は空になります',
  convertKindChooseAgain: '変える先を選び直してください。',
  convertKindLoading: '読み込んでいます',
  convertKindForbidden: '種類を変えられるのは、作った人と{leader}だけです',
  // 変えられない理由。選べなくして添える（読んで分かるもの）と、送って断られたときの文（409 の details.reason）。
  // 画面が先に分かるもの（完了している、配下がある、取り込んだ、スプリントに入っている）は、送る前に同じ文を出す
  convertBlockedCompleted: '{done}しているため、種類を変えられません。先に{done}を取り消してください',
  convertBlockedHasChildren:
    '配下に{children}があるため、種類を変えられません。先に配下を別の親へ移すか、削除してください',
  convertBlockedImported: '取り込んだ{task}は、種類を変えられません',
  convertBlockedInSprint: '{sprint}に入っている{task}は、種類を変えられません。先に{sprint}から外してください',
  convertBlockedHasComments: 'コメントがある{task}は、種類を変えられません。コメントは変えた先へ移せないためです',
  convertBlockedHasAttachments: '添付がある{task}は、種類を変えられません。添付は変えた先へ移せないためです',
  convertBlockedHasDependencies:
    '前後の関係がある{task}は、種類を変えられません。相手がアーカイブや受信箱にある場合は、バックログに戻してから関係を外してください',
  convertBlockedHasFieldValues: '決まった欄に値がある{task}は、種類を変えられません。先に欄の値を消してください',
  convertBlockedParentCompleted: '置く先の{epic}が{done}しているため、{story}・{bug}・{issueTask}には変えられません',
  convertBlockedParentCompletedStory:
    '親の{epic}が{done}しているため、種類を変えられません。先に{epic}の{done}を取り消してください',
  convertBlockedTooLong:
    '受け入れ条件を本文の末尾に写すと、本文の上限を超えるため変えられません。先に本文を短くしてください',
  convertFailed: '種類を変えられませんでした。もう一度試してください',
  convertGone: 'この項目は見つかりません。一覧を読み直します',
  epicDeleteNoChildren: '配下の{story}はありません。',
  storyDeleteNoChildren: '配下の{task}はありません。',
  epicDeleted: '{epic}を削除しました',
  storyDeleted: '{story}を削除しました',
  // タスクの引き出しの前後関係と、先に終えるタスクを選ぶダイアログ
  taskDependencies: 'サブタスクの前後関係',
  taskDependencyPrerequisites: '先に終えるサブタスク',
  taskDependencyDependents: 'このサブタスクを待つサブタスク',
  taskDependencyNone: 'なし',
  taskDependencyChoose: '先に終えるサブタスクを選ぶ',
  taskDependencySearch: 'サブタスクの題',
  taskDependencySearchButton: '探す',
  taskDependencyCandidate: '候補',
  taskDependencySelect: '候補を選ぶ',
  taskDependencyOption: '{title}（{status}）',
  taskDependencyMore: 'さらに読む',
  taskDependencyDuplicateTitle: '{title} · {id}',
  taskDependencyIncomplete: '未完了',
  taskDependencyNoCandidates: '候補がありません',
  taskDependencyAdd: '付ける',
  taskDependencyRemoveLabel: '「{title}」との関係を外す（{relation}）',
  taskDependencyCycle:
    'この関係を付けると、サブタスクが互いの完了を待つため付けられません。アーカイブや受信箱のサブタスクとの関係も含めて判定します。',
  taskDependencySelf: '同じサブタスクは選べません。',
  taskDependencyLimit:
    '前後の関係はサブタスク1件につき20件までです。アーカイブや受信箱のサブタスクとの関係も含みます。',
  taskDependencyGone: '相手かこのサブタスクが見つかりません。',
  taskDependencyQueryInvalid: '検索する言葉を短くするか、数を減らしてください。',
  taskDependencySearchFailed: '候補を読めませんでした。',
  taskDependencySaveFailed: '関係を保存できませんでした。',
  ganttDependencyConnect: '別のサブタスクのバーへ引いて、前後の関係を付ける',
  ganttDependencyRelation: '「{first}」を先に終え、「{waiting}」が待つ',
  ganttDependencyConflict: '待つサブタスクの開始日が、先に終えるサブタスクの終了日より前です。',
  ganttDependencyWarnLabel: '{relation}。{warning}',
  ganttDependencyHidden: '「{title}」と表示されていないサブタスクの関係を読む',
  ganttDependencyRemove: '関係を外す',
  ganttDependencySaving: 'サブタスクの前後関係を保存しています',
  taskDependencyRefreshFailed: '保存しました。関係の一覧を読み直してください。',
  // 変更の履歴（引き出しの「変更の履歴」の節。src/lib/task-history.ts が列の名前と値を文にする）
  historyTitle: '変更の履歴',
  historyEmpty: 'まだ変更はありません。',
  historyLoadFailed: '変更の履歴を読み込めませんでした。',
  historyMore: 'さらに読む',
  historyMoreFailed: '続きを読み込めませんでした。もう一度試してください。',
  // 変えた人のいない行（同期などの定期処理と、運用者の操作）
  historyActorSystem: '定期処理か運用者',
  historyCreated: '作成した',
  historyUpdated: '変更した',
  historyCompleted: '{done}にした',
  historyDeleted: '削除した',
  historyRestored: '削除を取り消した',
  historyReopened: '{done}を戻した',
  historyChange: '{before} → {after}',
  historyFieldEdited: '{field}を直した',
  historyNone: 'なし',
  historyFieldOther: 'そのほかの欄',
  historyFieldParent: '親の{story}',
  // 太陽の印（today_on）の履歴の欄名。画面の区分の名前（sectionToday）とは別に、印の名前を保つ
  historyFieldToday: '今日やる',
  // 名前が空の人、区分、親（読めなかった名前）
  historyUnknownName: '不明',
  // 「さらに読む」で行を足したことを、読み上げに伝える
  historyMoreAdded: '{count} 件を足しました',
  // 保存した後の読み直しに失敗したとき。前に読めた行は残し、節の上に添える
  historyReloadFailed: '最新の変更の履歴を読み込めませんでした。',

  // コメント（引き出しの「コメント N」のタブ。src/lib/components/TaskComments.svelte）。N は消していないコメントの数
  drawerTabs: 'コメントと変更の履歴',
  commentsTab: 'コメント {count}',
  commentEmpty: 'まだコメントはありません。',
  commentLoadFailed: 'コメントを読み込めませんでした。',
  commentReloadFailed: '最新のコメントを読み込めませんでした。',
  commentOlder: '前のコメントを読む',
  commentOlderFailed: '前のコメントを読み込めませんでした。もう一度試してください。',
  // 「前のコメントを読む」で足したことを、読み上げに伝える
  commentOlderAdded: '前のコメントを {count} 件足しました',
  commentEdited: '編集済み',
  commentEdit: '編集',
  commentDelete: '削除',
  commentEditLabel: 'コメントを直す',
  // 消したコメント。本人が消したら「削除されました」だけ、本人以外（{leader}）が消したら消した人の名前を添える
  commentDeleted: '削除されました',
  commentDeletedBy: '{name}が削除しました',
  commentNewLabel: 'コメントを書く',
  commentPlaceholder: 'Markdown で書けます',
  commentSend: '送る',
  commentSending: 'コメントを送っています',
  commentSaving: 'コメントを保存しています',
  commentField: 'コメント',
  commentRequired: 'コメントを書いてから送ってください',
  commentSent: 'コメントを送りました',
  commentSaved: 'コメントを直しました',
  commentRemoved: 'コメントを削除しました',
  commentUndo: '取り消す',
  // 「取り消す」の付いたトースト。続けて消したとき、どのコメントかが分かるよう、書いた人と日時を添える
  commentRemovedBy: '{name}が {at} に書いたコメントを削除しました',
  commentRestored: 'コメントを元に戻しました',
  commentSendFailed: 'コメントを送れませんでした。書いた文は残しています。もう一度試してください。',
  commentSaveFailed: 'コメントを保存できませんでした。書いた文は残しています。もう一度試してください。',
  commentDeleteFailed: 'コメントを削除できませんでした。もう一度試してください。',
  // 直している間に、ほかの人（{leader}）がそのコメントを消した。書きかけは欄に残し、一覧を読み直す
  commentGoneWhileEditing: 'このコメントは削除されました。書きかけの文は欄に残しています。',
  commentAlreadyDeleted: 'このコメントはすでに削除されています',
  // 権限が無かった（ロールが替わったなど）。一覧を読み直して、出せる操作を出し直す
  commentForbidden: 'このコメントは操作できません。一覧を読み直しました。',
  // フォーカスを置いたときに読む、コメントの一覧と欄の領域の名前
  commentThread: 'コメントの一覧',
  // 書きかけのまま書き込めなくなった（終了した）。欄は読み取り専用で残し、写せるようにする
  commentDraftReadOnly: '終了した{workspace}には送れません。書きかけの文は写して残せます。',

  // 計画の画面（design/plan.html）と、スプリントの作成と変更のダイアログ（kit.js の sprintCreate）
  planPageName: '{plan}・{name}',
  // 計画の画面の集計（ベロシティ、先のスプリントの棒、エピックごとの残り）
  velocity: 'ベロシティ',
  velocityAverage: '{velocity}（直近 {count} 回の平均）',
  velocityExcludedNote: '延長した{sprint}は除く',
  velocityEmpty: '終えた{sprint}がまだないので、{velocity}はまだ出ません。{sprint}を終えると、ここに出ます。',
  velocityAllExtended:
    '終えた{sprint}がすべて延長したものなので、{velocity}はまだ出ません。延長していない{sprint}を終えると出ます。',
  velocityBarItem: '{label} {points} pt',
  velocityBarExcluded: '（延長のため除外）',
  velocityAverageMark: '平均 {value}',
  velocityExcludedLabel: '延長 {days} 日・除外',
  planFilled: '入れた {points} pt',
  planFilledVelocity: '{velocity} {value}',
  planFilledLabel: '入れた {points} pt、{velocity} {value} pt',
  planFilledOver: '{over}（{velocity}より {gap} pt 多い）',
  planUnestimated: '未見積もり {count} 件',
  planTallyVelocity: '{velocity}（pt）',
  planTallyUnestimated: '未見積もり',
  planEpicsTitle: '{epic}ごとの残り',
  planEpicsEmpty: '進行中の{epic}はありません',
  planEpicRemaining: '残り（pt）',
  planEpicProgress: '進み',
  planSummaryFailed: '{velocity}と{epic}ごとの残りを読み込めませんでした。',
  planSummaryRetrying: '{velocity}と{epic}ごとの残りを読み直しています。',
  sprintCreate: '{sprint}を作る',
  sprintEdit: '{sprint}を直す',
  sprintPeriod: '{start}〜{end}',
  sprintLengthDays: '{length} 日',
  sprintActive: '進行中',
  sprintEmptyTitle: 'まだ{sprint}がありません',
  // 入れた{points}と{capacity}を見比べる言い方は、計画に作業量と基準の表示が入る（#66）とき戻す
  sprintEmptyText:
    '{sprint}は、期間を区切って{task}を進める単位です。作ると、ここに先の{sprint}が並びます。終えた{sprint}がたまると、ベロシティも出ます。',
  // リーダーでない人の空の状態。作り方の案内の代わりに、作るのは誰かを添える
  sprintEmptyMemberText: '{sprint}は、期間を区切って{task}を進める単位です。{sprint}を作るのは{leader}です。',
  sprintEmptyClosedText: '終了した{workspace}には、{sprint}を作れません。',
  // 先のスプリントが無いが、ベロシティかエピックの集計は出すときの空の状態（リーダー向けの文は、ベロシティが出ているときの言い回し）
  planLanesEmptyTitle: '先の{sprint}はありません',
  planLanesEmptyText: '{sprint}を作ると、ここに先の{sprint}が並び、入れた{points}をベロシティと見比べられます。',
  sprintEditAction: '直す',
  sprintEditLabel: '直す: {sprint}「{label}」',
  sprintDeleteAction: '削除する',
  sprintDeleteLabel: '削除する: {sprint}「{label}」',
  sprintFieldStart: '開始日',
  sprintFieldLength: '長さ（日）',
  sprintFieldEnd: '最終日',
  sprintFieldName: '名前（任意）',
  sprintNamePlaceholder: '空なら期間を名前にします',
  sprintFormHint: '長さは {min}〜{max} 日。作ったあと、{backlog}から{task}を入れてから始めます。',
  sprintStartRequired: '開始日を入れてください',
  sprintLengthInvalid: '長さは {min}〜{max} の整数で入れてください',
  sprintEndOutOfRange: '最終日が暦の範囲を外れます',
  sprintNameTooLong: '名前は {max} 字までです',
  sprintNameInvalidCharacter: '名前に使えない文字（制御文字や見えない文字）が入っています',
  sprintOverlap: '期間が、ほかの{sprint}と重なっています。開始日か長さを変えてください',
  sprintStarted: 'この{sprint}はもう始まっているので、直せません。一覧を読み直します',
  sprintGone: 'この{sprint}は見つかりません。一覧を読み直します',
  sprintForbidden: '{sprint}を作り、直し、削除するのは{leader}です',
  sprintBadRequest: '入力を受け付けられませんでした。値を見直してください',
  sprintCreateSubmit: '作る',
  sprintCreating: '作っています',
  sprintCreated: '{sprint}を作りました',
  sprintCreateFailed: '作れませんでした。もう一度試してください',
  sprintSave: '保存する',
  sprintSaving: '保存しています',
  sprintSaved: '{sprint}を保存しました',
  sprintSaveFailed: '保存できませんでした。もう一度試してください',
  sprintDeleteTitle: '{sprint}を削除する',
  sprintDeleteText: '{sprint}「{label}」を削除します。削除したものは画面から消え、この版では戻せません。',
  sprintDeleting: '削除しています',
  sprintDeleted: '{sprint}を削除しました',
  sprintDeleteStarted: 'この{sprint}はもう始まっているので、削除できません。一覧を読み直します',
  sprintDeleteFailed: '削除できませんでした。もう一度試してください',
  // 計画の画面のスプリントの行に入っているタスク、外す操作、「バックログから入れる」のダイアログ（design/plan.html）
  sprintTasksEmpty: 'まだ何も入っていません',
  sprintTasksSummary: '{count} 件・{points} pt',
  sprintTaskAddOpen: '{backlog}から入れる',
  sprintTaskAddOpenLabel: '{backlog}から入れる: {sprint}「{label}」',
  sprintTaskAddTitle: '{sprint}「{label}」に入れる',
  sprintTaskAddHint:
    '{story}を選ぶと、配下の{task}ごと入れます。配下の{task}だけを選ぶことはできません。ほかの{sprint}に入っているものは、こちらへ移します。',
  sprintTaskAddStoryMeta: '未完了の{task} {count} 件',
  sprintTaskAddRootTasks: '親のない{task}',
  sprintTaskAddInSprint: '{sprint}「{label}」から移します',
  sprintTaskAddNothing: '入れられる未完了の{task}がありません。{backlog}で起票してください。',
  sprintTaskAddSubmit: '{count} 件入れる',
  sprintTaskAddNoneSelected: '入れる{task}か{story}を選んでください',
  sprintTaskAddTooMany: '1回に入れられる{task}は {max} 件までです。選ぶ数を減らしてください',
  sprintTaskAdding: '入れています',
  sprintTaskAdded: '{count} 件入れました',
  sprintTaskSkippedCompleted: '{count} 件は{done}済みのため入れませんでした。入れるには、先に{done}を戻してください',
  sprintTaskSkippedUnavailable: '{count} 件は見つからないため入れませんでした',
  sprintTaskSkippedAlready: '{count} 件は既に入っていました',
  sprintTaskClosed:
    'この{sprint}は終了しているので、中身を変えられません。始まっていないか進行中の{sprint}を選び直してください。一覧を読み直します',
  sprintTaskAddCompleted:
    '{done}済みの{task}か{story}は入れられません。入れるには、先に{done}を戻してください。一覧を読み直します',
  sprintTaskAddGone: '{task}か{sprint}が見つかりません。一覧を読み直します',
  sprintTaskAddFailed: '入れられませんでした。もう一度試してください',
  sprintTaskInStory:
    '{story}の配下の{task}は1件だけ出し入れできません。{story}を選んで、配下ごと出し入れしてください。一覧を読み直します',
  sprintTaskTreeFailed: '{backlog}を読み込めませんでした',
  sprintTaskRemoveLabel: '外す: {title}',
  sprintTaskRemove: '外す',
  sprintTaskRemoving: '外しています',
  sprintTaskRemoved: '「{title}」を外しました',
  // 配下のサブタスクの行の外す口は、親のストーリーを配下ごと外す（#1932）
  sprintStoryRemoveLabel: '{story}ごと外す: {title}',
  sprintStoryRemove: '{story}ごと外す',
  sprintTaskRemoveCompleted: '{done}済みの{task}は外せません。外すには、先に{done}を戻してください。一覧を読み直します',
  sprintTaskRemoveGone: 'この{task}はもう入っていません。一覧を読み直します',
  sprintTaskRemoveFailed: '外せませんでした。もう一度試してください',
  // バックログの木の行と、タスクの詳細の、入っているスプリント
  sprintNone: '{backlog}',
  sprintPlanNote: '{plan}の画面で出し入れします',
  // 始まっていないスプリントの中で完了にして、スプリントから外れた（task-complete の left_sprint）
  taskLeftPlannedSprint: '始まっていない{sprint}から外れました',
  // スプリントに入れるダイアログ（SprintTaskPicker）の一覧、検索、足元の件数
  sprintTaskPickCount: '{count} 件を選んでいます',
  sprintTaskAddSubmitEmpty: '入れる',
  sprintTaskPickListLabel: '入れる{task}',
  sprintTaskPickSearch: '{task}と{story}のタイトルで絞る',
  sprintTaskPickSearchPlaceholder: 'タイトルで絞る',
  sprintTaskPickNoMatch: '当てはまる{task}がありません',
  // スプリントを始めるダイアログ（kit.js の DIALOGS.sprintStart）と、計画の画面の進行中のスプリントのゴール
  sprintStartAction: '始める',
  sprintStartLabel: '始める: {sprint}「{label}」',
  sprintStartTitle: '{sprint}を始める',
  sprintStartText: '{sprint}「{label}」を始めます。入っている{task}は {count} 件、{points} pt です。',
  sprintStartUnestimated: '未見積もりが {count} 件あります。始めることはできます。',
  sprintStartGoalPlaceholder: 'この{sprint}で何ができるようになるか',
  sprintStartGoalHint: '空でも始められます。{max} 字まで書け、{plan}と{board}の画面に出ます。',
  sprintStartGoalTooLong: '{sprintGoal}は {max} 字までです',
  sprintStartGoalInvalidCharacter: '{sprintGoal}に使えない文字が含まれています',
  sprintStartSubmit: '始める',
  sprintStarting: '始めています',
  sprintStartDone: '{sprint}を始めました',
  sprintStartFailed: '始められませんでした。もう一度試してください',
  // 進行中の{sprint}が既にあるとき。ダイアログを開いた時点で分かれば、押す前から出す
  sprintStartActiveExists: '進行中の{sprint}があるので、始められません。終えてから始めてください',
  // 最終日がワークスペースの今日より前のスプリント。期間を直すか、削除して作り直す
  sprintStartEnded: 'この{sprint}は最終日を過ぎているので、始められません。期間を直すか、削除して作り直してください',
  sprintStartAlreadyStarted: 'この{sprint}はもう始まっています。一覧を読み直します',
  sprintStartForbidden: '{sprint}を始めるのは{leader}です',
  // 進行中のスプリントを延ばすダイアログ（kit.js の DIALOGS.sprintExtend）と、ボードのスプリントの小窓の「延長する」
  sprintExtendAction: '延長する',
  sprintExtendSubmit: '{days} 日延長する',
  sprintExtendTitle: '{sprint}を延ばす',
  sprintExtendDays: '延ばす日数',
  sprintExtendRange: '1〜{max} 日',
  sprintExtendEnd: '新しい最終日',
  // ずれる{sprint}ごとの、今の期間 → 新しい期間と、ずれる日数
  sprintExtendShift: '{before} → {after}',
  sprintExtendShiftDays: '（{days} 日）',
  sprintExtendNoShift: '後ろの{sprint}は動きません',
  sprintExtendShiftMore: 'ほか {count} 本の{sprint}も、重なる分だけ後ろへずらします',
  // 予告の読み上げ。押し出す行を全部読むと長いので、新しい最終日とずらす本数だけを伝える
  sprintExtendPreviewSummary: '新しい最終日は {end}。後ろの{sprint}を {count} 本ずらします',
  sprintExtendVelocity: '延ばした{sprint}はベロシティの計算から除きます。',
  sprintExtended: '延長 {days} 日',
  sprintExtending: '延長しています',
  sprintExtendDone: '{sprint}を {days} 日延長しました',
  sprintExtendInvalid: '延ばす日数は 1〜{max} 日の整数で入力してください。全体の長さは{limit}日までです。',
  sprintExtendLimit: '長さが{limit}日のため、これ以上延長できません。',
  sprintExtendLoadFailed: '期間を読み込めませんでした。もう一度試してください。',
  sprintExtendFailed: '延長できませんでした。もう一度試してください。',
  sprintExtendNotActive: 'この{sprint}は進行中ではありません。画面を読み直しました。',
  sprintExtendChanged: '期間が変わりました。新しい期間を確かめて、もう一度試してください。',
  sprintHeaderEditAction: '編集',
  sprintHeaderEditLabel: '{sprint}を編集: {label}',
  sprintEditActive: '名前と{sprintGoal}を変更',
  sprintEditGoalHint: '{max} 字まで。空にすると消えます',
  // 終了のダイアログ（kit.js の DIALOGS.sprintEnd）と、ボードのスプリントの小窓と期限切れの知らせの「終える」
  sprintCloseAction: '終える',
  sprintCloseLabel: '終える: {sprint}「{label}」',
  sprintCloseTitle: '{sprint}を終える',
  sprintCloseText: '{sprint}「{label}」を終えます。終えた{sprint}の期間と中身は、あとから変えられません。',
  // 名前のあるスプリントの呼び名に期間を添える。名前の無いスプリントは期間が名前なので、期間を重ねない（sprintLabelWithPeriod）
  sprintLabelWithPeriod: '{label}（{period}）',
  sprintCloseLoadFailed: '{sprint}の状態を読み込めませんでした。もう一度試してください',
  sprintCloseStoriesAwaiting:
    '配下の{task}がすべて{done}なのに、{done}にしていない{story}が {count} 件あります。{done}にしないまま終えると持ち越しになり、{velocity}に入りません。入れるには、このダイアログを閉じ、{sprint}が進行中のうちに{story}を{done}にしてから終えてください。',
  sprintCloseCarryLegend: '終わらなかった{task} {count} 件の行き先',
  sprintCloseCarryTo: '{sprint}「{label}」へ持ち越す',
  sprintCloseCarryToNote: '同じ{task}をそのまま移します。',
  sprintCloseCarryBacklog: '{backlog}へ戻す',
  sprintCloseCarryBacklogNote: 'どの{sprint}にも入っていない状態にします。',
  sprintCloseCarryNoTarget: '持ち越せる{sprint}がありません。{backlog}へ戻します。',
  sprintCloseNoOpen: '終わらなかった{task}はありません。',
  sprintCloseGoalLegend: '{sprintGoal}は達成できましたか',
  sprintCloseGoalAchieved: '達成した',
  sprintCloseGoalMissed: '達成していない',
  sprintCloseSubmit: '終える',
  sprintClosing: '終えています',
  sprintClosedNone: '{sprint}「{label}」を終えました',
  sprintClosedToSprint: '{sprint}「{label}」を終えました。{task} {count} 件を{sprint}「{target}」へ持ち越しました',
  sprintClosedToBacklog: '{sprint}「{label}」を終えました。{task} {count} 件を{backlog}へ戻しました',
  sprintCloseNotActive: 'この{sprint}は進行中ではありません（もう終わっています）。読み直します',
  sprintCloseCarryTarget: '持ち越し先が使えなくなりました。選び直してください',
  sprintCloseChanged: '終える間に{task}が変わりました。読み直したので、行き先を確かめてもう一度押してください',
  sprintCloseForbidden: '{sprint}を終えるのは{leader}です',
  sprintCloseFailed: '終えられませんでした。もう一度試してください',
  // 最終日を過ぎた進行中のスプリントの知らせ（スプリントの画面と計画の画面）。終えるのはリーダー
  sprintOverdueLeader:
    '{sprint}「{label}」は最終日（{end}）を過ぎています。終わらなかった{task}の行き先を決めて、終えてください。',
  sprintOverdueMember: '{sprint}「{label}」は最終日（{end}）を過ぎています。終えるのは{leader}です。',
  // ボードの画面（design/sprint.html）。見出しは「ボード」だけで、スプリントの名前、期間と何日目かは帯のボタンと小窓に出す
  boardGroup: 'グループ',
  boardGroupNone: 'なし',
  boardGroupAssignee: '担当者',
  boardGroupNoParent: '親なし',
  boardGroupCount: '{count} 件',
  boardGroupChanged: '「{title}」の{assignee}を「{name}」に変更しました',
  boardGroupAssignSending: '{assignee}を変更しています。終わってからもう一度試してください。',
  boardMoveSending: 'カードの変更を保存しています。終わってからもう一度試してください。',
  boardGroupApplied: 'グループを「{group}」に変更しました',
  boardGroupDropBlocked: 'ここには移動できません',
  boardGroupEmpty: 'カードはありません',
  boardGroupEmptyCanAdd: 'カードはありません。列の末尾の行から{task}を足せます。',
  boardGroupPartial: '{assignment}。{reason}',
  sprintStoryFilterLabel: '{story}で絞り込む: {title}',
  sprintStoryFilterApplied: '{story}「{title}」で絞り込みました',
  sprintStoryFilterCleared: '{story}の絞り込みを外しました',
  sprintStoryFilterInvalid: '絞り込み対象の{story}が現在のボードにないため、絞り込みを外しました',
  sprintStoryFilterClearFailed: '絞り込みを外せませんでした。もう一度試してください',
  sprintStoryTotalsNote: '{sprint}の小窓の進み具合は全体、列の件数と{points}は絞り込み後の値です',
  sprintStoryCreateUnder: '絞り込んだ{story}の下に追加します',
  // ボードの道具の帯の左の絞り込み（#1502）。検索、担当のアバター、フィルターの小窓。条件は URL に残す
  boardFilterLabel: '{board}の絞り込み',
  boardSearch: '{board}を検索',
  boardSearchPlaceholder: 'タイトル・課題 ID で探す',
  titleSearchPlaceholder: 'タイトルで探す',
  boardAssigneeGroup: '{assignee}で絞り込む',
  // 帯に出しきれない担当の数。見える文字は「+{count}」で、読み上げと title にこの文を使う
  boardAssigneeMore: 'ほか {count} 人はフィルターから選べます',
  boardFilters: 'フィルター',
  boardFiltersCount: 'フィルター（{count}）',
  boardFiltersLabel: 'フィルター（{count} 件選択中）',
  boardFilterDialog: '{board}のフィルター',
  boardFilterNoChoices: '選べるものはありません',
  boardFilterClearAll: 'すべてクリア',
  boardFilterCleared: '絞り込みをすべて外しました',
  boardFilterInvalid: '絞り込み対象の一部が現在の{board}にないため、外しました',
  // 絞っている間、帯の下に条件ごとに並べる。{values} は値を「、」でつないだもの
  boardFilterCondition: '{label}: {values}',
  boardFilterSearchCondition: '「{q}」',
  boardFilterShown: '{total} 件中 {shown} 件を表示',
  // 絞った結果、カードが1枚も残らない列に出す（列には隠れたカードがある）
  boardColumnHidden: '絞り込みで {count} 件を隠しています',
  // 絞っている間に列の末尾の行で作った{task}が、絞り込みに当たらず見えないとき
  boardTaskAddedHidden: '「{title}」を{column}に足しました。絞り込みに当たらないため隠れています',
  // フィルターの小窓の値の横の数（ボード全体で当たるカードの数）。見える文字は数だけで、読み上げにこの文を使う
  boardFilterOptionCount: '{count} 件',
  sprintBoardAddStoryGone:
    'この{story}か{sprint}か{column}が見つかりません。{task}は作られていません。一覧を読み直します',
  sprintBoardPageName: '{board}・{name}・{workspace}',
  sprintBoardPageNameEmpty: '{board}・{workspace}',
  // ボードの道具の帯の右端のスプリントのボタンと小窓（#1498）。ボタンの見える文字は名前（無ければ期間）
  sprintPopoverLabel: '{sprint}の情報: {label}',
  // 見える言葉（sprintPopoverOverdueNote）を読み上げの名前にも含める（音声で見えるとおりに呼べるように）
  sprintPopoverLabelOverdue: '{sprint}の情報: {label} {note}（最終日を過ぎています）',
  sprintPopoverDialog: '{sprint}の情報',
  sprintPopoverOverdueNote: '期限切れ',
  sprintPopoverPeriod: '{period}・{length} 日のうち {day} 日目',
  sprintBoardRegion: '{sprint}「{label}」の{column}とカード',
  sprintBoardColumnEmpty: 'なし',
  sprintBoardAddTask: '{task}を足す',
  // 列の中の欄の案内。列は狭いので短く言い切り、Enter の案内はショートカットの一覧に置く
  sprintBoardAddTaskPlaceholder: '{task}を足す',
  sprintBoardAddTaskIn: '{task}を足す: {column}',
  // 列の末尾の追加の行の下に並べる、作る前に選ぶチップの組の名前。列の名前で区別する（#1501）
  draftAttrsLabel: '作る{task}の{assignee}と{due}: {column}',
  sprintBoardTaskAdded: '「{title}」を{column}に足しました',
  sprintBoardAddGone: 'この{sprint}か{column}が見つかりません。{task}は作られていません。一覧を読み直します',
  // 担当を選んで送り 404 で断られたとき。列とスプリントのほか、選んだ人が外れたことも理由になりうる（#1501）
  sprintBoardAddAssigneeGone:
    'この{sprint}か{column}、選んだ{assignee}が見つかりません。{task}は作られていません。一覧を読み直します',
  // 絞り込んだ{story}の下に、担当を選んで作って 404 で断られたとき（#1501）
  sprintBoardAddStoryAssigneeGone:
    'この{story}か{sprint}か{column}、選んだ{assignee}が見つかりません。{task}は作られていません。一覧を読み直します',
  sprintBoardAddNotActive: 'この{sprint}はもう進行中ではないので、{task}は作られていません。一覧を読み直します',
  sprintBoardAddDoneColumn: '{done}の{column}には{task}を足せないので、作られていません。一覧を読み直します',
  shortcutSprintCardColumns: '選んだカードを隣の{column}へ（{done}のカードは左で戻す）',
  shortcutSprintCardOrder: '選んだ未完了カードを{column}の中で動かす',
  shortcutSprintColumnAdd: '{column}の末尾の空の行に題を打ち、{task}を足す',
  sprintBoardColumnToggle: '{column}の開閉',
  sprintBoardColumnPoints: '{points} pt',
  // ボードの列の見出しの「⋯」と名前の書き換え、上限（#1504）。リーダーにだけ出し、完了の列には出さない
  boardColumnCountLabel: '{count} 件',
  boardColumnCountWithin: '{count} 件（上限 {limit} 件）',
  boardColumnCountOver: '{count} 件。上限の {limit} 件を超えています',
  boardColumnMenu: '{column}「{name}」',
  boardColumnRename: '名前を変更',
  boardColumnRenameLabel: '{column}の名前を変更: {name}',
  boardColumnNameField: '{column}の名前',
  boardColumnLimitAction: '上限を決める',
  boardColumnMoveLeft: '左へ移動',
  boardColumnMoveRight: '右へ移動',
  boardColumnLimitTitle: '{column}の上限',
  boardColumnLimitText: '「{name}」に置く{task}の数の目安です。超えても移せて、作れますが、件数が警告の色になります。',
  boardColumnLimitField: '上限（件）',
  boardColumnLimitHint: '{min}〜{max} の整数。空にすると上限なし',
  boardColumnLimitInvalid: '{min}〜{max} の整数を入れるか、空にしてください',
  boardColumnLimitSave: '決める',
  boardColumnLimitSaving: '上限を保存しています',
  boardColumnLimitSaved: '「{name}」の上限を {limit} 件にしました',
  boardColumnLimitCleared: '「{name}」の上限を外しました',
  boardColumnMoved: '「{name}」を左から {position} 番目へ移しました',
  boardColumnMoving: '{column}を移しています',
  boardColumnGone: 'この{column}はほかの画面で削除されています。読み直します',
  boardColumnForbidden: '{column}を変えられるのは{leader}です。読み直します',
  sprintBoardKeyHint:
    'カードを別の{column}へドラッグして移すか、カードを選んで Alt と ← → で隣の{column}、Alt と ↑ ↓ で{column}の中を動かせます。カードの「⋯」のメニューでも同じです。{done}の{column}の手前の{column}から次へ送ると、{done}になります。{done}のカードは Alt と ← か「⋯」で戻せます。戻せないときは理由を知らせます。',
  sprintBoardEmptyTitle: '進行中の{sprint}はありません',
  sprintBoardEmptyLeaderText:
    '{plan}の画面で{sprint}を作り、{backlog}から{task}を入れてから始めます。始めると、ここに{column}とカードが並びます。',
  sprintBoardEmptyMemberText:
    '{sprint}を作って始めるのは{leader}です。{sprint}に入っていない{task}も、{backlog}から進めて{done}にできます。',
  sprintBoardEmptyClosedText: '終了した{workspace}では、{sprint}を始められません。',
  sprintBoardOpenPlan: '{plan}を開く',
  sprintBoardOpenBacklog: '{backlog}を開く',
  // カードの移動。カードの「⋯」のメニューの項目（メニューの名前が題を持つので、項目には題を添えない）
  moveColumnPrev: '前の{column}へ',
  moveColumnReopen: '前の{column}へ（{done}を戻す）',
  moveColumnNext: '次の{column}へ',
  // 最後の完了でない列のカードの「次の列へ」。完了の列へ移す代わりに完了にする
  moveColumnComplete: '{done}の{column}へ（{complete}）',
  // 選んだカードの説明（aria-describedby）。{points} はポイントか未見積もりの文
  sprintCardSummary: '{points}、{assignee}は{name}',
  sprintCardSummaryUnassigned: '{points}、{unassigned}',
  sprintCardSummaryAssignee: '{assignee}は{name}',
  sprintCardReopenBlockedSummary: '{summary}、{done}を戻せません',
  // 動かした後の読み上げ。{index} は移した先の{column}の中で何番目か、{total} はその件数
  sprintCardMoved: '「{title}」を{column}の {index} 番目に移しました（{total} 件中）',
  sprintCardNoPrevColumn: 'これより前の{column}はありません',
  // 次の{column}が無い（完了の列が無い）ときだけ。最後の完了でない列の「次の列へ」は完了にする
  sprintCardNoNextColumn: 'これより後の{column}はありません',
  sprintCardMoveDoneColumn: '{done}の{column}へは、ここから移せません。一覧を読み直します',
  sprintCardMoveNotActive: 'この{sprint}はもう進行中ではありません。一覧を読み直します',
  sprintCardMoveGone: 'この{task}か{column}が見つかりません。一覧を読み直します',
  sprintCardMoveFailed: '動かせませんでした。一覧を読み直します',
  sprintCardCompleting: '{done}にしています',
  sprintCardReopening: '{done}を戻しています',
  // 完了か戻しを送っている間に押された、もう1つの完了か戻し。送らずに捨てたことを読み上げる
  sprintCardBusyCompleting: '{done}にしています。終わってからもう一度試してください。',
  sprintCardBusyReopening: '{done}を戻しています。終わってからもう一度試してください。',
  // 完了を戻して、{column}へ移した（task-reopen）
  sprintCardReopened: '「{title}」の{done}を戻し、{column}へ移しました',
  retrySection: 'もう一度試す（{section}）',
  // 画面は出さない（開発の状況の説明になるため）。積載量の欄が入る（#66）ときに言い方を決め直す
  meOtherSettingsNote:
    '今は API トークン、テーマ、届いた招待を扱えます。1日の基準、稼働期間、休み、月の基準の上書き、積載量の合計は、これから足します。',
  // パスワードの変更（マイプロフィールの節）
  mePasswordChange: 'パスワードを変える',
  mePasswordCurrent: '現在のパスワード',
  mePasswordNew: '新しいパスワード',
  mePasswordConfirm: '新しいパスワード（確認）',
  mePasswordSessionNote: '変更すると、ほかの端末やブラウザーではログインし直す必要があります。',
  mePasswordHint: '12〜128文字',
  mePasswordInvalid: '新しいパスワードは12〜128文字で入力してください。',
  mePasswordMismatch: '新しいパスワードと確認欄が一致しません。',
  mePasswordIncorrect: '現在のパスワードが違います。',
  mePasswordRateLimited: 'パスワード変更の試行が多すぎます。しばらく待ってから試してください。',
  mePasswordFailed: 'パスワードを変えられませんでした。もう一度試してください。',
  mePasswordSaving: 'パスワードを変えています',
  mePasswordChanged: 'パスワードを変えました。',
  // マイプロフィールの稼働の基準（#1805）
  meCapacityTitle: '1日の基準',
  meCapacityDesc: '1日の時間と許容幅、稼働する曜日を設定します。変更は翌月から適用されます。',
  meCapacityDailyHours: '1日の時間',
  meCapacityTolerance: '許容幅（±%）',
  meCapacityEffectiveMonth: '適用を始める月（UTC）',
  meCapacityWeekdays: '稼働する曜日',
  meCapacityWeekday: '{day}曜日',
  meCapacityCurrent: '{month}の基準は1日 {hours} 時間、許容幅 ±{percent}%、稼働する曜日は {weekdays} です。',
  meCapacityHistory: '1日の基準の履歴',
  meCapacityHistoryMonth: '適用を始めた月',
  meCapacityHours: '{hours} 時間',
  meCapacityPercent: '±{percent}%',
  meCapacitySelectDay: '稼働する曜日を1つ以上選んでください。',
  meCapacityPeriodTitle: '稼働期間',
  meCapacityPeriodDesc: '期間の外の日は基準に数えません。空欄にした側の日付では区切りません。',
  meCapacityStart: '稼働開始日',
  meCapacityEnd: '稼働終了日',
  meCapacityDateOrder: '稼働終了日は、開始日と同じ日か後の日にしてください。',
  meCapacityOverrideTitle: '月の基準の上書き',
  meCapacityOverrideDesc: '按分では合わない月は、当月以降の基準を時間で上書きできます。',
  meCapacityOverrideMonth: '月',
  meCapacityOverrideHours: '時間',
  meCapacityOverrideSave: '上書きする',
  meCapacityOverrideRemove: '取り消す',
  meCapacityOverrideRemoveLabel: '{month}の上書きを取り消す',
  meCapacityOverrideRemoved: '上書きを取り消しました。',
  meCapacityOverridePast: '当月以降の月を指定してください。',
  meCapacityMoreLoaded: '続きを読み込みました。',
  meCapacityNoMore: 'これより前の上書きはありません。',
  meCapacitySave: '保存する',
  meCapacitySaving: '保存しています',
  meCapacityReading: '稼働の基準を読み込んでいます',
  meCapacitySaved: '保存しました。',
  meCapacityReadFailed: '稼働の基準を読み込めませんでした。',
  meCapacityWriteFailed: '変更できませんでした。もう一度試してください。',
  meCapacityMonthChanged: '月が変わりました。設定を読み直してください。',
  meCapacityReload: '設定を読み直す',
  // マイプロフィールの休み（#1806）
  meTimeOffTitle: '休み',
  meTimeOffDesc: '終日または半日の休みを日付ごとに登録できます。',
  meTimeOffDate: '日付',
  meTimeOffKind: '長さ',
  meTimeOffFull: '終日',
  meTimeOffHalf: '半日',
  meTimeOffAdd: '登録する',
  meTimeOffRemove: '{date} の休みを消す',
  meTimeOffList: '登録した休み',
  meTimeOffEmpty: '登録した休みはありません。',
  meTimeOffReadFailed: '休みの一覧を読み込めませんでした。',
  meTimeOffReadMore: '以前の休みを表示する',
  meTimeOffAddFailed: '休みを登録できませんでした。もう一度試してください。',
  meTimeOffRemoveFailed: '休みを消せませんでした。もう一度試してください。',
  meTimeOffAdding: '休みを登録しています',
  meTimeOffRemoving: '休みを消しています',
  meTimeOffAdded: '休みを登録しました。',
  meTimeOffRemoved: '休みを消しました。',
  // 自分のテーマ（マイプロフィールの節。選んだ瞬間に保存する）。{label} はテーマの名前
  meThemeDesc: '画面の見た目。選ぶとすぐに変わります。自分だけに効きます。',
  meThemeSaving: 'テーマを保存しています',
  meThemeChanged: 'テーマを「{label}」に変えました',
  meThemeFailed: 'テーマを変えられませんでした。もう一度試してください。',
  // マイプロフィールの「届いた招待」（この組織のワークスペースへの招待。別の組織の招待は組織の切り替えから）。文は invitationLine
  meInvitationsFailed: '届いた招待を読み込めませんでした',
  // アカウントのメニューの「マイプロフィール」に付ける、届いた招待の件数。{count} は件数
  navInvitationsBadge: '招待 {count}',
  navInvitationsLabel: '、届いた招待 {count}件',
  // セッションごとの API トークンの発行の知らせ
  tokenNoticeLabel: 'API トークンの発行の知らせ',
  tokenNoticeTitle: '未確認の API トークンの発行が{count}件あります',
  tokenNoticeLatest: '最新: {name} / {scope}',
  tokenNoticeRevoked: '取り消し済み',
  tokenNoticeHint:
    '身に覚えがなければ、設定でトークンを確かめ、ログインし直してから、ほかの端末とトークンを締め出してください。',
  tokenNoticeSettings: '設定を開く',
  tokenNoticeSeen: '確かめた',
  tokenNoticeSaved: 'API トークンの発行を確かめました',
  tokenNoticeSaving: '確認を保存しています',
  tokenNoticeSeenFailed: '確認を保存できませんでした。もう一度「確かめた」を押してください。',
  tokenNoticeLoadFailed: 'API トークンの発行の知らせを読み込めませんでした。',
  tokenNoticeUpdateFailed: 'API トークンの発行の知らせを更新できませんでした。もう一度試してください。',
  // API トークン（マイプロフィールの節。docs/development.md の「API トークン」）。組織の外の画面なので、言葉は organization
  apiTokenTitle: 'API トークン',
  apiTokenDesc: 'CLI や MCP に渡す鍵。発行した人と同じ権限の範囲で、画面を通さずに API を呼べます。',
  apiTokenFormLabel: 'API トークンの発行',
  apiTokenNameLabel: '名前',
  apiTokenNameHint: '何に使う鍵か分かる名前（{max}文字まで）',
  apiTokenScopeLabel: '範囲',
  apiTokenScopeRead: '読み取り',
  apiTokenScopeWrite: '書き込み',
  apiTokenScopeHint: '読み取りは見るだけ。書き込みは、あなたの権限で変えることもできます。',
  apiTokenLifetimeLabel: '有効日数',
  apiTokenLifetimeHint: '1〜{max}日。期限が来ると使えなくなります',
  apiTokenCreate: '発行する',
  apiTokenCreating: '発行しています',
  apiTokenReauthRequired:
    'API トークンを発行するには、ログインし直してください。発行はログインから{minutes}分以内に限られます。',
  apiTokenReauth: 'ログインし直す',
  apiTokenNameRequired: '名前を入力してください',
  apiTokenNameTooLong: '名前は{max}文字までです',
  apiTokenLifetimeInvalid: '有効日数は1〜{max}の整数で入力してください',
  apiTokenLimitReached: '発行できるトークンは{max}件までです。使わないものを取り消してください',
  apiTokenLoaded: 'API トークンの一覧を読み込みました',
  apiTokenCreateFailed: '発行できませんでした。時間をおいて、もう一度試してください',
  apiTokenIssuedTitle: 'API トークンを発行しました',
  apiTokenIssuedLead: '「{name}」の値です。',
  apiTokenValueLabel: 'トークンの値',
  apiTokenCopy: 'コピーする',
  apiTokenCopied: 'トークンの値をコピーしました',
  apiTokenCopyFailed: 'コピーできませんでした。値を選んで、手でコピーしてください',
  apiTokenOnce: 'この値は二度と見られません。閉じる前にコピーして、安全な場所に保管してください。',
  apiTokenIssuedExpires: '{expires} まで使えます。',
  apiTokenListLabel: '発行済みの API トークン',
  apiTokenHeaderExpires: '期限',
  apiTokenHeaderLastUsed: '最後に使った日',
  apiTokenActionsHeader: '操作',
  apiTokenNeverUsed: '未使用',
  apiTokenRevoke: '取り消す',
  apiTokenRevokeLabel: 'API トークン「{name}」を取り消す',
  apiTokenRevokeTitle: 'API トークン「{name}」を取り消しますか',
  apiTokenRevokeText:
    '取り消すと、このトークンはすぐ使えなくなります。元に戻せません。使っている CLI や MCP は、新しく発行したトークンに替えてください。',
  apiTokenRevoking: '取り消しています',
  apiTokenRevoked: '「{name}」を取り消しました',
  apiTokenRevokeFailed: '取り消せませんでした。時間をおいて、もう一度試してください',
  // 節の末尾の危険な操作。今のセッションと同時刻以前のほかのセッションと、すべてのトークンを無効にする。{sessions} と {tokens} は件数
  apiTokenRevokeAllTitle: 'ほかの端末とトークンを締め出す',
  apiTokenRevokeAllDesc:
    '端末をなくしたときや、値が漏れたかもしれないときのための操作です。ほかの端末のログインと、発行済みのすべての API トークンを使えなくします。',
  apiTokenRevokeAllReauth: '締め出す前にログインし直す',
  apiTokenRevokeAllNotice:
    '後からログインした端末は残ります。疑わしいときは、このブラウザでログインし直してから実行してください。',
  apiTokenRevokeAll: 'ほかの端末とトークンを締め出す',
  apiTokenRevokeAllDialogTitle: 'ほかの端末とトークンを締め出しますか',
  apiTokenRevokeAllText:
    'ほかの端末のログインと、発行済みのすべての API トークンを使えなくします。このブラウザのログインは残ります。\n\n後からログインした端末は残ります。疑わしいときは「やめる」で戻り、このブラウザでログインし直してから実行してください。\n\n元に戻せません。使っている CLI や MCP は、新しく発行したトークンに替えてください。',
  apiTokenRevokeAllConfirm: '締め出す',
  apiTokenRevokingAll: '締め出しています',
  apiTokenRevokedAll: 'ほかの端末のセッション{sessions}件と、API トークン{tokens}件を締め出しました',
  apiTokenRevokeAllFailed: '締め出せませんでした。時間をおいて、もう一度試してください',
  apiTokenEmptyTitle: '発行済みの API トークンはありません',
  apiTokenEmptyText: '発行すると、ここに並びます。',
  apiTokenLoadFailed: 'API トークンを読み込めませんでした',

  // 日付に曜日を添える（kit.js の withWeekday）。曜日は 0 が日曜
  dateWithWeekday: '{date}（{weekday}）',
  weekday0: '日',
  weekday1: '月',
  weekday2: '火',
  weekday3: '水',
  weekday4: '木',
  weekday5: '金',
  weekday6: '土',

  // Markdown の本文。変換が終わらなかった本文を、書かれたまま出すときの注記
  markdownPlainNote: '整形せずに表示しています',
  // リンクは新しいタブで開く。リンクの補足（aria-describedby）として読み上げに伝える
  markdownNewTab: '新しいタブで開きます',
  // 横にスクロールするコードと表の枠の名前。キーボードで枠にフォーカスを置いて動かすため、読み上げに名前を伝える
  markdownCodeRegion: 'コード',
  markdownTableRegion: '表',

  // 完成の定義（設定の画面の節、詳細の引き出しの完了の操作の横、バックログの画面の上、スプリントの画面の完了の列）。
  // {dod} は辞書の言葉を画面が渡す
  dodDesc:
    'すべての{task}に共通する完了の基準。{backlog}の上と、{sprint}の{done}の{column}と、完了の操作の横に出します。',
  dodFieldLabel: 'Markdown',
  dodHint: 'Markdown で書けます。空にして保存すると、どこにも出しません。',
  dodSave: '保存する',
  dodSaving: '{dod}を保存しています',
  dodSaved: '{dod}を保存しました',
  dodCleared: '{dod}を空にしました',
  dodUnchanged: '保存した内容から変わっていません',
  // {max} は桁区切りの数（100,000）を画面が渡す
  dodTooLong: '{dod}は {max} 字までです',
  dodInvalidCharacter: '{dod}に使えない文字が含まれています',
  dodSaveFailed: '{dod}を保存できませんでした。もう一度「保存する」を押してください。',
  // 403 と 404（リーダーでなくなった、ワークスペースが見つからない）。枠を読み直す
  dodUnavailable: '保存できませんでした。操作できない状態です。画面を読み直しました。',
  // ほかの画面で同時に書かれて、やり直しても書けなかった（409 の conflict）。書いた文は欄に残す
  dodConflict: 'ほかの画面で同時に変わったため、保存できませんでした。もう一度「保存する」を押してください。',
  dodEmptyReadOnly: 'まだ{dod}がありません。',
  // 詳細の引き出しの完了の印の横。{at} は完了した日時
  taskCompletedAt: '{done} {at}',

  // ワークスペースの設定の画面（/[slug]/w/[id]/settings。見本は design/settings.html）
  settingsPageName: '{settings}・{name}',
  settingsForbiddenTitle: 'この画面には入れません',
  settingsForbiddenText: '{settings}を開けるのは{leader}と{admin}だけです。',
  repository: 'リポジトリ',
  categoriesDesc:
    '{epic}に振ると配下が引き継ぎます。「月ごとに計上する」{category}は、完了の記録に計上月を持ちます。切り替えても、すでにある完了の記録の計上月は変わりません。',
  repositoriesDesc:
    '{task}がどのリポジトリの作業かを示します。{task}に1つまで振れ、行のチップかサブタスクの詳細で選びます。',
  categoryBilledMonthly: '月ごとに計上する',
  categoryBilledMonthlyLabel: '月ごとに計上する: {name}',
  definitionListLabel: '{kind}の一覧',
  definitionEmptyTitle: 'まだ{kind}がありません',
  definitionEmptyText: '下の欄から足せます。',
  definitionEmptyReadOnly: 'まだ{kind}がありません。',
  definitionNewLabel: '新しい{kind}の名前',
  definitionAdd: '{kind}を足す',
  definitionRenameHint: '名前を直す',
  definitionNameLabel: '{kind}の名前',
  definitionDuplicate: '同じ名前の{kind}があります',
  definitionLimit: '{kind}は {max} 件までです。使わないものを削除してから足してください',
  definitionBadRequest: '名前に使えない文字が含まれています',
  definitionSaveFailed: '{kind}を保存できませんでした。もう一度試してください。',
  definitionSaved: '「{name}」を保存しました',
  definitionAddNotFound: '足せませんでした。画面を読み直します',
  definitionDeleting: '{kind}を削除しています',
  definitionDeleteAction: '削除',
  definitionDeleteConfirm: '削除する',
  settingsRefreshFailed: '一覧を更新できませんでした',
  settingsRefreshed: '一覧を更新しました',
  settingsBackToBacklog: '{backlog}へ戻る',
  definitionsLoadFailed: '{category}とリポジトリの一覧を読み込めませんでした。',
  repositoryEmptyHint: 'リポジトリは{leader}が{settings}の画面で足せます。',
  categoryCurrentUnread: '今の{category}（一覧を読み込めませんでした）',
  definitionAdded: '「{name}」を足しました',
  definitionSaving: '{kind}を保存しています',
  definitionGone: 'この{kind}はほかの画面で削除されています。一覧を読み直します',
  definitionChanged: 'ほかの画面で変わったため、できませんでした。一覧を読み直します',
  definitionMoved: '「{name}」を {position} 番目に移しました',
  definitionMoveFailed: '移せませんでした。一覧を読み直します',
  definitionDeleteLabel: '削除: {name}',
  definitionDeleteTitle: '「{name}」を削除する',
  categoryDeleteText:
    '振っていた{epic}、{story}、{task}は{category}なしに戻ります。完了の記録は元の{category}のまま残ります。',
  repositoryDeleteText: '振っていた{task}はリポジトリなしに戻ります。',
  definitionDeleted: '「{name}」を削除しました',
  definitionDeleteFailed: '削除できませんでした。もう一度試してください。',
  // 起票のダイアログ、エピックとストーリーのダイアログ、詳細の引き出しの区分とリポジトリ
  categoryNone: '{category}なし',
  categoryInherited: '親から引き継ぎ',
  repositoryNone: 'なし',
  repositoryHint: '複数のリポジトリにまたがる作業は、リポジトリごとに{task}を分けます。',
  categoryHasParent: '親のある{task}には{category}を振れません。親の{category}を引き継ぎます。',
  definitionRefGone: '選んだ{kind}は削除されています。選び直してください',

  // タスクの決まった欄（#173。設定の節、引き出しの欄）。リーダーが付けた欄の名前は辞書を通さず、そのまま出す
  detailFieldKind: '決まった欄',
  detailFieldsTitle: '{detail}の決まった欄',
  detailFieldsDesc: '{task}ごとに書いてほしい欄。名前は付けたままで、訳しません。',
  detailFieldsLimitNote: '{kind}は {max} 件まで足せます（いま {count} 件）。',
  detailFieldsLimitReached:
    '{kind}は {max} 件に達しているため、これ以上は足せません。使わないものを削除すると足せます。',
  detailFieldDeleteText: '削除した欄は{task}の{detail}に出なくなります。元には戻せません。',
  fieldValueEmpty: 'まだ書かれていません。',
  // 決まった欄の「書く」ボタン。本文の「編集」と、読み上げの名前も文字も重ならないようにする
  fieldValueWrite: '書く',
  fieldValueRewrite: '書き直す',
  fieldValueWriteLabel: '{field}を書く',
  fieldValueRewriteLabel: '{field}を書き直す',
  fieldValueChanged:
    'ほかの人が先にこの欄を直しました。最新の内容を読み直しました。書いた内容は欄に残してあります。続けて書くと、書いた内容で上書きします。',
  fieldValueRefreshFailed:
    'ほかの人が先にこの欄を直しましたが、最新の内容を読み直せませんでした。しばらくしてから、もう一度試してください。',
  fieldValueGone: 'この欄は削除されています。画面を読み直します',
  historyDetailWritten: '「{name}」を書いた',
  historyDetailEdited: '「{name}」を直した',
  historyDetailCleared: '「{name}」を空にした',
  // 木の行の区分とリポジトリの印。見えない文字で種類を添える
  chipPrefix: '{kind}：',

  // ワークスペースの設定の画面の列の節（見本は design/settings.html の列）。リーダーが付けた列の名前は辞書を通さず
  // そのまま出し、完了の列だけ辞書の名前（done）を出す
  columnsDesc:
    '{sprint}の{column}。名前は付けたままで、訳しません。{task}が残っている{column}を削除するときは移し先を選びます。',
  columnDoneNote: '常に末尾',
  columnTaskCount: '削除すると {count} 件を移す',
  columnNameRequired: '名前を入れてください',
  columnNameTooLong: '名前は {max} 字までです',
  columnNameInvalidCharacter: '名前に使えない文字（制御文字、ゼロ幅のスペースなど）が含まれています',
  columnSaveChanged: 'ほかの画面で変わったため、保存できませんでした。もう一度試してください',
  columnDeleteLastHint: '最後の{column}は削除できません',
  columnDeleteText:
    '{count} 件の{task}が残っています。移し先の{column}を選んでください。{sprint}ごとに、移し先の末尾へ今の順で移ります。終了した{sprint}の{task}は変わりません。',
  columnDeleteTextEmpty: '移す{task}はありません。終了した{sprint}の{task}は変わりません。',
  columnDeleteTarget: '移し先の{column}',
  columnDeletedMoved: '「{name}」を削除し、{count} 件の{task}を「{target}」へ移しました',
  columnDeleteLast: '最後の{column}は削除できません。一覧を読み直します',
  columnDeleteTargetRequired:
    '確かめている間に{task}が入りました。もう一度、移し先を選んでください。一覧を読み直します',
  columnDeleteTargetInvalid: '移し先に選べない{column}です。選び直してください。一覧を読み直します',
  columnDeleteNotFound: '削除する{column}か移し先の{column}が見つかりません。一覧を読み直します',

  // ---- 受信箱の画面（design/inbox.html）----
  inboxPageName: '{inbox} - {name}',
  inboxTallyArrived: '届いたもの',
  inboxSourceDone: '取り込み元で完了',
  inboxSourceMissing: '取り込み元で見つからない（最後に確認できたのは {date}）',
  inboxSynced: '最後に成功した同期は {date} です。届いたものは{workspace}の全員に見えます。',
  inboxNeverSynced: 'まだ同期に成功していません。届いたものは{workspace}の全員に見えます。',
  inboxNoConnectionTitle: '{connection}がまだありません',
  inboxNoConnectionText:
    'Backlog や GitHub を{connection}として登録すると、自分が担当している課題や PR が次の同期でここに届きます。取り込み元を使わないなら、この画面は使いません。',
  inboxEmptyTitle: '届いたものはありません',
  inboxEmptyText: '次の同期で新しく取り込んだ{task}がここに届きます。',
  inboxListLabel: '{inbox}の{task}',
  inboxSelectAll: 'すべて選ぶ',
  inboxSelectFirst: '先頭の {limit} 件を選ぶ',
  inboxSelectRow: '「{title}」を選ぶ',
  inboxArrived: '届いた {date}',
  inboxRepositoryLabel: '「{title}」の{repository}',
  inboxRepositoryNone: '{repository}を選ぶ',
  inboxMoveRow: '{backlog}へ',
  inboxMoveRowLabel: '「{title}」を{backlog}へ入れる',
  inboxMoveSelected: '選んだものを{backlog}へ',
  inboxSelectedCount: '{count} 件を選んでいます',
  inboxNote: '{backlog}へ入れたものは末尾に並びます。入れるまで、{backlog}、{sprint}、{today}には出ません。',
  inboxLimitNote: '新しい {shown} 件を出しています（全 {total} 件）。入れると、残りが出ます。',
  inboxSelectHint: '入れる{task}の左の欄を選んでください。',
  inboxSelectLimit: '一度に入れられるのは {limit} 件までです。',
  inboxMoved: '{count} 件を{backlog}へ入れました',
  inboxMovedOne: '「{title}」を{backlog}へ入れました',
  inboxMoveStale: '{inbox}が変わっていたため、入れられませんでした。一覧を読み直しました。',
  inboxMoveNotFound: '選んだ{task}が見つかりませんでした。一覧を読み直しました。',
  inboxMoveClosed: 'この{workspace}は終了しているため、入れられません。',
  inboxMoveFailed: '入れられませんでした。もう一度試してください。',
  inboxMoveUnreachable: '通信できませんでした。もう一度試してください。',
  inboxMoveWorking: '{backlog}へ入れています',
  inboxArchiveSelected: '選んだものを{archive}へ',
  inboxArchiveRow: '{archive}へ',
  inboxArchiveRowLabel: '「{title}」を{archive}へ移す',
  inboxArchiveWorking: '{archive}へ移しています',
  inboxArchived: '{count} 件を{archive}へ移しました',
  inboxArchivedOne: '「{title}」を{archive}へ移しました',
  inboxArchiveStale: '{inbox}が変わっていたため、移せませんでした。一覧を読み直しました。',
  inboxArchiveClosed: 'この{workspace}は終了しているため、移せません。',
  inboxArchiveFailed: '移せませんでした。もう一度試してください。',
  inboxArchiveLink: '{archive}を見る',

  // ---- アーカイブの画面（design/archive.html）----
  archivePageName: '{archive} - {name}',
  archiveTallyArchived: '{archive}したもの',
  archiveNote:
    '取り込んだ{task}のうち、この{workspace}で扱わないもの。検索、{capacity}、{today}には出ません。同期で取り込み元の属性は更新しますが、完了しても知らせません。',
  archiveEmptyTitle: '{archive}は空です',
  archiveEmptyText: '{inbox}や{backlog}で扱わない{task}を移すと、ここに並びます。',
  archiveListLabel: '{archive}した{task}',
  archivedBy: '{name}が {date} に{archive}',
  archivedAt: '{date} に{archive}',
  archiveBack: '{inbox}へ戻す',
  archiveBackLabel: '「{title}」を{inbox}へ戻す',
  archiveRestored: '「{title}」を{inbox}へ戻しました',
  archiveRestoreStale: '{archive}が変わっていたため、戻せませんでした。一覧を読み直しました。',
  archiveRestoreNotFound: '選んだ{task}が見つかりませんでした。一覧を読み直しました。',
  archiveRestoreClosed: 'この{workspace}は終了しているため、戻せません。',
  archiveRestoreFailed: '戻せませんでした。もう一度試してください。',
  archiveLimitNote: '新しい {shown} 件を出しています（全 {total} 件）。戻すと、残りが出ます。',

  // ---- タスクをアーカイブへ移す（引き出しと行）----
  taskArchive: '{archive}へ移す',
  taskArchived: '「{title}」を{archive}へ移しました',
  taskArchivedDetachedStory: '「{title}」を{archive}へ移しました。親から外れています',
  taskArchivedDetachedSprint: '「{title}」を{archive}へ移しました。{sprint}から外れています',
  taskArchivedDetached: '「{title}」を{archive}へ移しました。親と{sprint}から外れています',
  taskArchivedReloadFailed: '{task}は{archive}へ移しましたが、画面を読み直せませんでした。もう一度試してください。',
  taskArchiveCompleted: '完了した{task}は{archive}へ移せません。',
  taskArchiveFailed: '移せませんでした。もう一度試してください。',
  taskArchiveStale: '{task}が変わっていたため、移せませんでした。読み直しました。',

  // ---- 接続の画面（design/connections.html）----
  connectionPageName: '{connection} - {name}',
  connectionTallyActive: '有効',
  connectionTallyError: 'エラー',
  connectionTallyStopped: '停止',
  connectionNote:
    '取り込みは定期的に行われます。{connection}は{workspace}の全員が見られ、認証情報は暗号化して保存し、画面には末尾の4文字しか出しません。',
  connectionListLabel: '{connection}の一覧',
  connectionStateActive: '有効',
  connectionStateError: 'エラー',
  connectionStateStopped: '停止',
  connectionFactOwner: '登録した人',
  connectionFactSource: '取り込み元',
  connectionFactScope: '取り込む範囲',
  connectionFactScopeNone: 'まだ選んでいません（選ぶまで何も取り込みません）',
  connectionFactLastSuccess: '最後に成功',
  connectionFactLastSuccessNone: 'まだありません',
  connectionFactCredential: '認証情報',
  connectionOwnerUnknown: '登録した人が見つかりません',
  connectionErrorCallout: '{message}（{at}、{count} 回続けて失敗）',
  connectionErrorCalloutPlain: '{message}',
  connectionStoppedAuthFailed: '認証に失敗したので止めました。',
  connectionStoppedOther: '止まっています。',
  connectionStoppedOwner: '登録した人が止めました。再開はできません。使うときは新しく登録してください。',
  connectionStoppedLeader: '{leader}が止めました。再開はできません。使うときは新しく登録してください。',
  connectionStoppedWorkspaceClosed: '{workspace}を終了したので止めました。',
  connectionStop: '止める',
  connectionStopTitle: '「{name}」を止めますか',
  connectionStopBody:
    '停止した{connection}は同期せず、トークンを保存しても再開しません。取り込む範囲は変わらず、取り込み済みの{task}も残ります。',
  connectionStopBodyResumable:
    'この{connection}は、新しいトークンを保存すれば再開できる状態です。止めると再開できなくなり、使うときは新しく登録します。取り込む範囲は変わらず、取り込み済みの{task}も残ります。',
  connectionManageBodyDiscards: '開いている編集と範囲の選択は閉じ、入力した内容は消えます。',
  connectionStopConfirm: '止める',
  connectionStopDone: '「{name}」を止めました',
  connectionDelete: '削除',
  connectionDeleteTitle: '「{name}」を削除しますか',
  connectionDeleteBody:
    '保存した認証情報を消して、一覧から外します。取り込み済みの{task}は残ります。元には戻せません。',
  connectionDeleteConfirm: '削除する',
  connectionDeleteDone: '「{name}」を削除しました',
  connectionManageGone: 'この{connection}は見つからないか、操作できません。一覧を読み直します',
  connectionManageBusy:
    '別の操作が進んでいるため、この{connection}の操作を始められませんでした。終わってからもう一度試してください',
  connectionManageFailed: '操作できませんでした。もう一度試してください',
  connectionStoppedMemberLeft: '{workspace}を抜けたので止めました。',
  connectionStoppedUserDisabled: 'アカウントが無効になったので止めました。認証情報は消えています。',
  connectionNextWhoOwner: '登録した{owner}か{leader}',
  connectionNextWhoLeader: '{leader}',
  connectionNextStopped: '{who}に、止まっていることを伝えてください。',
  connectionNextError: '失敗が続くようなら、{who}に伝えてください。',
  connectionChooseScope: '範囲を選ぶ',
  connectionEmptyTitle: '{connection}がまだありません',
  connectionEmptyText:
    '下の「新しい{connection}を登録する」の欄から、自分の GitHub の認証情報で登録すると、自分が担当の Issue と、自分が作者か担当の PR が{inbox}に届きます。',
  connectionEmptyReadonly: '{connection}はまだありません。この{workspace}は終了しているため、登録できません。',
  connectionRegisterTitle: '新しい{connection}を登録する',
  connectionRegisterHint: '自分の認証情報で、自分の担当分を取り込みます',
  connectionStepRegister: '認証情報を入れて登録する',
  connectionStepScope: '取り込む範囲を選ぶ',
  connectionStepScopeLocked: '登録すると、同じ画面で続けて範囲を選べます。',
  connectionSourceGithub: 'GitHub',
  connectionSourceGithubHint: 'Issue、PR、自分宛てのレビュー依頼のうち、自分の担当分を取り込みます',
  connectionNameLabel: '表示名',
  connectionNamePlaceholder: '例: ミナトの GitHub',
  connectionNameRequired: '表示名を入れてください',
  connectionNameTooLong: '表示名は50字までです',
  connectionNameInvalid: '表示名に使えない文字が入っています',
  connectionCredentialLabel: 'fine-grained personal access token',
  connectionCredentialPlaceholder: 'GitHub の設定で発行したもの',
  connectionCredentialHint:
    'GitHub の設定で発行した fine-grained PAT を入れます。取り込むリポジトリを選び、Issues と Pull requests を読むだけの権限にしてください。',
  connectionCredentialRequired: 'トークンを入れてください',
  connectionCredentialShape: 'トークンの形が違います。GitHub で発行した fine-grained PAT を入れてください。',
  connectionCredentialRejected:
    'GitHub がこのトークンを受け付けませんでした。期限切れや取り消しでないか、権限を確かめてください。',
  connectionPrivacyNotice:
    '取り込んだ内容は、private なリポジトリのものも含めて{workspace}の全員に見えます。範囲を選ぶまでは何も取り込みません。',
  connectionOrgApprovalNotice:
    '組織のリポジトリは、組織が fine-grained PAT を承認制にしていると、承認されるまで公開リポジトリしか読めません。private を取り込むときは、組織の管理者に承認を頼んでください。',
  connectionEdit: '編集',
  connectionEditTitle: '{connection}を編集',
  connectionEditCredentialLabel: '新しい GitHub の PAT',
  connectionEditCredentialHint: '空欄のまま保存すると、現在のトークンを使い続けます。',
  connectionEditResumeHint:
    '新しいトークンを入れて保存すると、この{connection}は再開します。空欄のままでは停止が続きます。',
  connectionEditStillStopped: 'トークンを保存しても、この{connection}は停止したままです。',
  connectionEditSave: '保存する',
  connectionEditSaving: '保存しています',
  connectionEditKeysUnavailable:
    'サービスの設定に不備があるため、認証情報を更新できません。管理者か運用者に、サービスの設定を確かめるよう伝えてください。',
  connectionEditNetworkCredential: '通信できませんでした。トークンを入れ直して、もう一度試してください。',
  connectionEditNetwork: '通信できませんでした。もう一度試してください。',
  connectionEditSaved: '「{name}」を更新しました',
  connectionUpdateCredentialFailed: '保存できませんでした。トークンを入れ直して、もう一度試してください。',
  connectionUpdateFailed: '保存できませんでした。もう一度試してください。',
  connectionStoppedEditHint: '編集から新しいトークンを保存すると、次の同期から再開します。',
  connectionSubmit: '登録する',
  connectionSubmitting: '確かめています',
  connectionRegistered: '「{name}」を登録しました。続けて取り込む範囲を選んでください。',
  connectionScopeLoading: '範囲の候補を読み込んでいます',
  connectionScopeLegend: '取り込むリポジトリ',
  connectionScopeHint: '選んだものだけを取り込みます。選ばずに保存すると、何も取り込みません。後で選び直せます。',
  connectionScopeEmpty: 'このトークンで読めるリポジトリがありません。トークンの対象のリポジトリを確かめてください。',
  connectionScopeCount: '{count} 件を選んでいます',
  connectionScopeLimit: '一度に選べるのは {limit} 件までです。',
  connectionScopeSave: '範囲を保存する',
  connectionScopeSaving: '保存しています',
  connectionScopeSaved: '「{name}」の範囲を保存しました',
  connectionScopeCancel: 'あとで選ぶ',
  connectionScopeRetry: '候補を読み直す',
  connectionScopeRejected: '保存した認証情報を GitHub が受け付けませんでした。トークンを確かめてください。',
  connectionScopeStopped:
    'この{connection}は止まっているため、範囲を選べません。止まった理由は、一覧のこの{connection}の行に出ています。',
  connectionScopeGone: 'この{connection}の範囲は、登録した本人しか選べません。一覧を読み直します。',
  connectionScopeInvalid: '選んだリポジトリが候補にありません。候補を読み直してください。',
  connectionScopeFailed: '範囲を扱えませんでした。もう一度試してください。',
  connectionFactMapping: '状態から{column}への対応',
  connectionFactMappingNone: 'なし（{sprint}に入れるとき、先頭の{column}に置きます）',
  connectionFactMappingArrow: '{status} → {column}',
  connectionFactDue: '取り込み元の期限',
  connectionFactDueShown: '出す',
  connectionFactDueIgnored: '無視する',
  connectionMappingOpen: '{column}の対応',
  connectionMappingTitle: '状態から{column}への対応',
  connectionMappingHint:
    '取り込んだ{task}を{sprint}に入れたとき、取り込み元の状態に合う{column}に置きます。選ばない状態は先頭の{column}に置きます。完了の{column}は選べません。',
  connectionMappingNoStatus: 'まだ取り込んだ{task}が無いため、選べる状態がありません。取り込んだ後に選べます。',
  connectionMappingDefault: '先頭の{column}（既定）',
  connectionMappingColumnLabel: '{status} の{column}',
  connectionMappingIgnoreDue: '取り込み元の期限を無視する',
  connectionMappingIgnoreDueHint:
    '期限を運用していない取り込み元向けの設定です。選ぶと、取り込み元の期限を{task}に出しません。外すと、次の同期で期限が戻ります。',
  connectionMappingSave: '保存する',
  connectionMappingSaving: '保存しています',
  connectionMappingSaved: '「{name}」の対応を保存しました',
  connectionMappingCancel: '閉じる',
  connectionMappingRetry: '{column}を読み直す',
  connectionMappingInvalid: '選んだ{column}が使えません。{column}の一覧を読み直してください。',
  connectionMappingGone: 'この{connection}の対応は、登録した本人しか選べません。一覧を読み直します。',
  connectionMappingColumnsFailed: '{column}を読み込めませんでした。読み直してください。',
  connectionMappingFailed: '対応を保存できませんでした。もう一度試してください。',
  connectionSyncNow: '今すぐ同期',
  connectionSyncing: '同期しています',
  connectionSyncDone: '{count} 件届きました',
  connectionSyncNone: '新しく届いたものはありません',
  connectionSyncMore: '{count} 件届きました。続きは次の同期で届きます',
  connectionSyncNoScope: '取り込む範囲がまだ選ばれていないため、何も取り込んでいません',
  connectionSyncAuthFailed:
    'GitHub が認証情報を受け付けず、この{connection}を止めました。理由は{connection}の欄に出ています',
  connectionSyncError: '同期できませんでした。5分ほどおいて、もう一度押してください',
  connectionSyncRateLimited: '今すぐ同期は、{connection}ごとに5分に1回までです。しばらくしてからもう一度押してください',
  connectionSyncStopped: 'この{connection}は止まっているため、同期できません',
  connectionSyncFailed: '同期を始められませんでした。もう一度試してください',
  connectionSyncGone: 'この{connection}は見つかりません。一覧を読み直します',
  connectionWorkspaceClosed: 'この{workspace}は終了しているため、登録、編集、範囲の保存、同期ができません。',
  connectionLimit: '登録できる{connection}の数の上限に達しています。',
  connectionRateLimited: '短い間に試しすぎました。少し待ってからもう一度試してください。',
  connectionUnreachable: 'GitHub に届きませんでした。しばらくしてからもう一度試してください。',
  connectionCreateInvalid: '入力を受け付けられませんでした。表示名とトークンを確かめてください。',
  connectionCreateUnreachable:
    'GitHub に届きませんでした。しばらくしてから、トークンを入れ直してもう一度試してください。',
  connectionCreateRateLimited: '短い間に試しすぎました。少し待ってから、トークンを入れ直してもう一度試してください。',
  connectionReadonlyNote: 'この{workspace}は終了しているため、{connection}の登録、編集、範囲の保存ができません。',
  connectionScopeTarget: '範囲を選ぶ{connection}: {name}',
  connectionCredentialLast4: '末尾',
  connectionCredentialKeysUnavailable:
    'サービスの設定に不備があるため、接続を登録したり範囲を扱ったりできません。管理者か運用者に、サービスの設定を確かめるよう伝えてください。',
  connectionCreateFailed: '登録できませんでした。もう一度試してください。',
  pointRateTitle: '{points}の換算',
  pointRateDescription: '{capacity}で{points}を時間に直す比率です。変更は翌月以降に適用します。',
  pointRateCurrent: '現在は 1 {points}あたり {hours} 時間です。',
  pointRateLastKnown: '前回の確認時は 1 {points}あたり {hours} 時間でした。',
  pointRateStale: '最後に確認できた値と保存済みの変更を表示しています。',
  pointRateNoCurrent: '今月に適用される換算比率はありません。',
  pointRateHours: '1 {points}あたり（時間）',
  pointRateHoursValue: '{hours} 時間',
  pointRateMonth: '適用を始める月',
  pointRateMonthHint: '{month} 以降の月を選べます。入力する場合は YYYY-MM の形にしてください。',
  pointRateHistoryMonth: '適用開始月',
  pointRateScheduled: '適用予定',
  pointRateSave: '換算比率を保存する',
  pointRateSaving: '換算比率を保存しています。',
  pointRateSaved: '換算比率を保存しました。',
  pointRateHoursInvalid: '0 より大きい時間を入力してください。',
  pointRateMonthInvalid: '{month} 以降の月を YYYY-MM の形で入力してください。',
  pointRateMonthStarted: '指定した月はすでに始まっています。{month} 以降の月を選んでください。',
  pointRateLoadFailed: '換算比率を読み込めませんでした。',
  pointRateSaveFailed: '換算比率を保存できませんでした。もう一度試してください。',
});

export type DictionaryKey = keyof typeof dictionary;

export type TemplateParams = Record<string, string | number>;

// {名前} を params の値で埋める。params に無い名前はそのまま残す（欠けに気づけるように）
export function format(template: string, params: TemplateParams = {}): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

export function word(key: DictionaryKey, params?: TemplateParams): string {
  return format(dictionary[key], params);
}
