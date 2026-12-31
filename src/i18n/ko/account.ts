// why: `pnpm i18n:translate` overwrites this file. Fix wording in src/i18n/en or src/i18n/glossary.json.
import type { LocaleNamespace } from "../localeNamespace"

export default {
  openPlay: "플레이로 이동",
  signIn: "로그인",
  authModal: {
    title: "로그인 또는 계정 만들기",
    subtitle: "기존 계정을 사용하거나 무료 계정을 만드세요.",
  },
  localGamesStay:
    "로컬 게임은 이 기기에 남습니다. 이 계정에 추가한 게임은 다시 로그인하면 다시 표시됩니다.",
  legal: {
    heading: "법적 고지",
    privacyPolicy: "개인정보 처리방침",
    termsOfUse: "이용 약관",
    licenseAgreement: "라이선스 계약",
    licenseAgreementHint: "브라우저에서 Apple 표준 라이선스 계약을 엽니다",
    cookiePolicy: "쿠키 정책",
    gameContent: "제3자 게임 콘텐츠",
    licenseOpenFailed: "라이선스 계약을 열 수 없습니다",
  },
  accountData: {
    label: "계정 및 데이터",
    accessibilityLabel: "계정 및 데이터",
    accessibilityHint: "계정 삭제 및 데이터 상세 정보를 엽니다",
  },
  shareUsage: "Scryve와 사용 데이터 공유",
  settings: {
    title: "설정",
    localDefaults: "로컬 게임 기본값",
    general: "일반",
    appearance: "화면 스타일",
    about: "정보",
    version: "버전",
    players: "플레이어",
    openScryveTo: "Scryve를 열 때 표시할 화면",
    launchDestination: {
      play: "플레이",
    },
    game: "게임",
    chooseGame: "새 게임 시작 설정",
    haptics: {
      label: "햅틱 피드백",
    },
    theme: {
      heading: "테마",
      system: "시스템",
      light: "라이트",
      dark: "다크",
    },
    appIcon: {
      heading: "앱 아이콘",
      changeFailed: "앱 아이콘을 변경할 수 없습니다. 다시 시도하세요.",
      lockedPro: "{{name}}, Scryve Pro",
      foilHeading: "Scryve Foil",
      opensPro: "Scryve Pro를 엽니다",
      proFailed: "Scryve Pro를 확인할 수 없어 Pro 아이콘이 잠겨 있습니다.",
      names: {
        Default: "기본",
        Two: "2",
        Three: "3",
        Midnight: "미드나잇",
        Graphite: "그래파이트",
        Ink: "잉크",
        Outline: "아웃라인",
        Bone: "아이보리",
        Paper: "페이퍼",
        Ash: "애시",
        Pencil: "펜슬",
        Foil: "Foil",
        Contour: "컨투어",
        Stripes: "스트라이프",
        Neon: "네온",
        Blueprint: "블루프린트",
        Gilded: "길디드",
        Prism: "프리즘",
        Holo: "홀로",
      },
    },
    prices: "카드 가격",
    otherStores: {
      label: "다른 판매처에만 가격이 있을 때",
      helper: "TCGplayer 가격이 항상 우선합니다. '포함'은 다른 판매처의 가격을 합계에 더합니다.",
    },
    notifications: {
      heading: "알림",
      feedbackReplies: "피드백 답변",
      feedbackRepliesHelper: "답변은 항상 내 피드백에 표시됩니다",
      renewalReminders: "갱신 알림",
      renewalRemindersHelper_other: "구독 갱신 {{count}}일 전",
      channel: "답변 및 알림",
      feedbackReplyPreview: "내 피드백에 새 답변이 있습니다",
      blockedTitle: "알림이 꺼져 있습니다",
      blockedBody: "설정에서 Scryve 알림을 켜세요.",
      openSettings: "설정 열기",
    },
    privacy: {
      heading: "개인정보 보호",
      shareUsageHelper:
        "기본값은 꺼짐입니다. 계정과 연결되지 않은 임의의 ID로 사용 데이터를 공유합니다. 자세한 내용은 개인정보 처리방침을 확인하세요.",
      saveFailed: "선택을 저장할 수 없습니다. 다시 시도하세요.",
      unavailable:
        "이 빌드에서는 사용 데이터 공유를 사용할 수 없습니다. PostHog 이벤트가 전송되지 않습니다.",
      storeLinks: "스토어 링크로 Scryve 후원",
      storeLinksHelper:
        "외부로 연결되는 티씨지플레이어와 카드 킹덤 링크에는 추가 비용 없이 추천 태그가 포함될 수 있습니다.",
    },
    appInfo: {
      heading: "앱 정보",
      analyticsId: "분석 ID: {{id}}",
      analyticsIdHint:
        "이 ID는 사용 데이터를 찾는 데 쓰입니다. 데이터 삭제를 요청하려면 이 ID를 privacy@sowinghope.how로 이메일로 보내세요.",
      version: "버전: {{value}}",
      build: "빌드: {{value}}",
      runtime: "런타임: {{value}}",
      update: "업데이트: {{value}}",
      channel: "채널: {{value}}",
      platform: "플랫폼: {{value}}",
      notApplicable: "해당 없음",
      unavailable: "사용할 수 없음",
      bundled: "내장",
      development: "개발",
    },
    beta: {
      label: "베타 업데이트",
      helper: "정식 출시 전 업데이트를 먼저 받습니다. 불안정할 수 있습니다.",
    },
    scanEvals: {
      label: "평가용 스캔 녹화",
      helper: "스캔하는 동안 소리 없이 카메라를 녹화해 스캔 라이브러리로 전송합니다.",
      sendTo: "전송 대상",
      share: "아직 전송되지 않음: {{megabytes}} MB. 다른 방법으로 공유",
      shareUnanswered: "확인되지 않은 라벨: {{megabytes}} MB. 확인 없이 공유",
    },
    backToPreview: "미리보기로 돌아가기",
    backToPreviewFailed: "미리보기로 돌아갈 수 없습니다. 다시 시도하세요.",
    copyDebugInfo: "디버그 정보 복사",
    copied: "복사됨",
    copyFailed: "복사할 수 없습니다. 다시 시도하세요.",
    turns: {
      label: "턴",
      helper: "현재 누구의 턴인지 표시합니다. 턴 칩을 탭하면 다음 플레이어에게 넘어갑니다.",
    },
    mobileData: {
      label: "모바일 데이터로 게임 파일 다운로드",
      helper:
        "끄면 규칙 검색 및 카드 스캔을 개선하는 파일은 Wi-Fi에 연결될 때까지 대기합니다. 사용 중인 저장 공간: {{megabytes}} MB.",
      downloading: "다운로드 중: {{share, percent}}",
    },
    syncStats: {
      label: "전문가용 통계",
      helper:
        "온라인 및 근처 게임에서 변경 내용이 각 기기에 전달되는 데 걸리는 시간과 카드 스캐너가 카드를 찾는 방식을 표시합니다.",
    },
  },
  support: {
    pageTitle: "Scryve 지원",
    pageDescription:
      "자주 묻는 질문의 답을 찾거나, 기능을 제안하거나, 버그를 신고하거나, 지원팀에 문의하세요.",
    title: "지원",
    faq: {
      heading: "자주 묻는 질문",
      restorePro: {
        question: "Scryve Pro 복원",
        answer:
          "Scryve를 열고 계정으로 이동하여 Scryve Pro를 선택한 다음 구매 복원을 탭하세요. 최초 구매 때 사용한 Apple 또는 Google 계정을 사용하세요.",
      },
      manageSubscription: {
        question: "구독 관리 또는 해지",
        answer:
          "구독은 구매하신 스토어에서 관리합니다. iPhone 또는 iPad에서는 설정을 열고 내 이름을 탭한 다음 구독을 선택하세요. Android에서는 Google Play를 열고 프로필을 탭한 다음 결제 및 정기 결제를 선택하세요.",
      },
      gameTrouble: {
        question: "게임에 문제가 있나요?",
        answer:
          "Scryve를 다시 시작한 후 다시 시도하세요. 문제가 계속되면 발생한 상황을 간단히 적어 여기에서 신고하세요.",
      },
      accountPrivacy: {
        question: "계정 또는 개인정보 문의",
        answer:
          "Scryve 계정 화면에서 계정을 관리할 수 있습니다. 계정 접근이나 삭제에 도움이 필요하면 지원팀에 이메일로 문의하세요.",
      },
    },
  },
  profile: {
    title: "계정",
    signedIn: "로그인됨",
    yourAccount: "내 계정",
    username: "사용자 이름",
    usernameHint: "플레이어 사용자 이름을 변경하는 대화 상자를 엽니다",
    changeUsernameTitle: "사용자 이름 변경",
    chooseUsername: "사용자 이름 선택",
    profileAndSecurity: "프로필 및 보안",
    profileHint: "프로필 관리 화면을 열어 이름, 이메일 주소, 비밀번호를 변경합니다",
    profileDetails: "이름, 이메일, 비밀번호, 로그인 방법.",
    independence:
      "Scryve는 독립적으로 운영되며, 게임 콘텐츠 고지에 명시된 게임 발행사, 권리 보유자, 데이터 제공자와 제휴하거나 승인을 받은 관계가 아닙니다.",
    signingOut: "로그아웃 중…",
    signOut: "로그아웃",
    signOutFailed: "로그아웃하지 못했습니다. 다시 시도하세요.",
    signOutFailedShort: "로그아웃하지 못했습니다",
    signInPrompt: "프로필을 열려면 먼저 로그인하세요.",
    reauthenticate: "다시 인증",
  },
  sessionExpired: {
    authReason: "세션이 만료되었습니다. 계정을 다시 연결하려면 다시 로그인하세요.",
    playToast: "{{handle}}님의 세션이 만료되었습니다. 로컬 플레이는 계속 가능합니다.",
    playToastAnonymous: "세션이 만료되었습니다. 로컬 플레이는 계속 가능합니다.",
    decksBanner: "{{handle}}님의 세션이 만료되었습니다. 동기화된 덱을 복원하려면 로그인하세요.",
    decksBannerAnonymous: "세션이 만료되었습니다. 동기화된 덱을 복원하려면 로그인하세요.",
    historyBanner: "{{handle}}님의 세션이 만료되었습니다. 클라우드 기록을 보려면 로그인하세요.",
    historyBannerAnonymous: "세션이 만료되었습니다. 클라우드 기록을 보려면 로그인하세요.",
    signIn: "로그인",
    dismiss: "닫기",
  },
  deleteAccount: {
    title: "계정 삭제",
    eyebrow: "계정 및 데이터",
    heading: {
      needsAttention: "삭제 확인이 필요합니다",
      inProgress: "삭제가 진행 중입니다",
      before: "계정을 삭제하기 전에",
      completed: "계정이 삭제되었습니다",
    },
    checkingStatus: "삭제 상태 확인 중…",
    intro:
      "Scryve 계정이 영구적으로 삭제되고 연결 게임 기록이 익명 처리됩니다. 먼저 진행 내용을 확인하세요.",
    steps: {
      cloud: {
        title: "클라우드 계정이 삭제됩니다",
        body: "프로필, 아바타, 로그인 정보, 초대, 계정에 연결된 연결 게임 데이터가 삭제됩니다.",
      },
      history: {
        title: "공유된 매치 기록이 익명 처리됩니다",
        body: '다른 플레이어에게는 매치 결과가 남지만, 회원님의 자리는 중립 아바타가 적용된 연결 해제된 "삭제된 플레이어"로 표시됩니다.',
      },
      local: {
        title: "로컬 게임은 이 기기에 남습니다",
        body: "이 기기의 기록에 있는 오프라인 게임은 계정에 추가한 게임을 포함해 그대로 남습니다.",
      },
      feedback: {
        title: "계정 없이 보낸 피드백은 남습니다",
        body: "계정을 포함해 보낸 피드백은 삭제됩니다. 계정 없이 보낸 피드백은 보낸 기기에 남습니다. 삭제하려면 지원을 열고 내 피드백에서 내 피드백 삭제를 탭하세요.",
      },
      signOut: {
        title: "모든 기기에서 로그아웃됩니다",
        body: "이 기기와 로그인된 다른 모든 기기에서 자동으로 로그아웃됩니다.",
      },
    },
    subscription: {
      heading: "Scryve Pro를 구독 중인가요?",
      body: "계정을 삭제해도 구독은 해지되지 않습니다. 구독한 곳에서 해지하기 전까지 요금이 계속 청구될 수 있습니다. 지금 삭제할 수는 있지만 남은 유료 기간 이용 권한은 사라집니다.",
      manageApple: "Apple 구독 관리",
      manageGoogle: "Google Play 구독 관리",
      web: "웹에서 구독하셨나요? 고객 포털에서 해지하세요. Scryve Pro 결제 이메일에는 모두 포털 링크가 있습니다.",
      manageWeb: "웹 구독 관리",
    },
    signedInAs: "{{email}}(으)로 로그인됨",
    confirmLabel: "계속하려면 {{word}}을(를) 입력하세요",
    submit: {
      submitting: "요청 제출 중…",
      retry: "계정 삭제 다시 시도",
      delete: "계정 영구 삭제",
    },
    footnote: {
      retry:
        "다시 시도하면 마지막으로 완료되지 않은 단계부터 이어서 진행되며, 익명 처리된 데이터는 복원되지 않습니다.",
      first: "삭제는 즉시 시작되며 처리가 시작되면 되돌릴 수 없습니다.",
    },
    status: {
      failed:
        "Scryve가 자동으로 완료하지 못했습니다. 이 페이지로 돌아와 요청을 다시 제출하여 다시 시도하세요.",
      identityPending:
        "연결 데이터가 익명 처리되었습니다. 이제 Scryve가 로그인 ID를 삭제하고 있습니다.",
      processing:
        "Scryve가 연결 게임 기록을 익명 처리하고 계정에 연결된 데이터를 삭제하는 중입니다. 이 페이지를 닫아도 됩니다.",
    },
    panel: {
      failed: {
        title: "삭제 확인 필요",
        body: "계정 데이터는 복원되지 않습니다. {{word}}을(를) 입력하고 다시 제출하여 남은 작업을 다시 시도하세요.",
      },
      completed: {
        title: "삭제 완료",
        body: "이 확인서에는 계정 정보가 포함되어 있지 않습니다.",
      },
      received: {
        title: "삭제 요청이 접수되었습니다",
        body: "요청이 처리되는 동안 새로운 연결 활동이 차단됩니다.",
      },
    },
    receipt: {
      completedBody: "Scryve가 로그인 계정을 삭제하고 연결 게임 기록을 익명 처리했습니다.",
      failedBody: "Scryve가 남은 삭제 작업을 자동으로 완료하지 못했습니다.",
      lastUpdated: "마지막 업데이트: {{day}} {{time}}",
      next: {
        completed: "추가로 필요한 조치는 없습니다.",
        failed: "다시 로그인하고 이 페이지로 돌아와 요청을 다시 시도하세요.",
        pending: "Scryve를 닫아도 됩니다. 다시 돌아오면 이 페이지에서 계속 확인합니다.",
      },
      signInToRetry: "로그인하여 다시 시도",
      returnHome: "홈으로 돌아가기",
    },
    route: {
      statusCheckFailed:
        "Scryve가 삭제 상태를 확인하지 못했습니다. 확인에 성공할 때까지 계정 삭제를 이용할 수 없습니다.",
      signInPrompt: "Scryve 계정 삭제를 요청하려면 로그인하세요.",
      checkingReceipt: "삭제 확인서 확인 중…",
      checkingAccount: "계정 확인 중…",
      reconnect: "계정을 삭제하기 전에 Scryve에 다시 연결하세요.",
      submitFailed: "삭제 요청을 제출하지 못했습니다",
    },
  },
  cloud: {
    signInToContinue: "계속하려면 로그인하세요.",
    chooseUsername: "플레이어 사용자 이름을 선택하세요.",
    reconnect: "계속하려면 다시 연결하세요.",
    chooseUsernameAction: "사용자 이름 선택",
    unavailableHeading: "연결 기능을 이용할 수 없음",
    localPlayAvailable: "로컬 게임은 계속 이용할 수 있습니다.",
    notConfigured:
      "이 빌드에서는 연결 기능을 이용할 수 없습니다. 로컬 게임은 계속 이용할 수 있습니다.",
  },
  billing: {
    proNeedsAccount:
      "Scryve Pro는 계정에 연결됩니다. 로그인하여 Pro를 구매하거나 이미 보유한 Pro를 이용하세요.",
    signInPrompt: {
      title: "모든 기기에서 Pro를 사용하시겠습니까?",
      body: "로그인하면 다른 기기와 웹에서도 Scryve Pro를 사용할 수 있습니다.",
      notNow: "나중에",
    },
    renewalPrompt: {
      title: "갱신 전에 알려 드릴까요?",
      body_other: "다음 연간 결제 {{count}}일 전에 알림을 받습니다.",
      notNow: "나중에",
      remind: "알림 받기",
    },
    access: {
      checking: "이용 권한 확인 중…",
      renews: "{{date}}에 갱신",
      availableUntil: "{{date}}까지 이용 가능",
      active: "{{plan}} 이용 중",
      unavailable: "상태를 확인할 수 없음",
      free: "무료 플랜",
    },
    loading: "Scryve Pro 불러오는 중",
    manage: "관리",
    manageAccessibilityLabel: "Scryve {{plan}} 구독 관리",
    viewOptions: "옵션 보기",
    viewOptionsAccessibilityLabel: "Scryve Pro 옵션 보기",
    paywallFailedTitle: "Scryve Pro를 열지 못했습니다",
    notConfigured: "Scryve Pro 구매가 설정되지 않았습니다.",
    missingApiKey: "RevenueCat 공개 API 키가 설정되지 않아 Scryve Pro 구매를 이용할 수 없습니다.",
    errors: {
      revenueCatNotConfigured: "RevenueCat이 설정되지 않았습니다.",
      unexpected: "구매 중 예기치 않은 오류가 발생했습니다.",
      offline: "인터넷에 연결한 후 다시 시도하세요.",
      notAllowed: "이 기기 또는 스토어 계정에서는 구매할 수 없습니다.",
      productUnavailable: "현재 스토어에서는 이 Scryve Pro 옵션을 이용할 수 없습니다.",
      pending: "스토어에서 아직 이 구매를 처리하는 중입니다. 완료되면 이용 권한이 업데이트됩니다.",
      misconfigured: "이 빌드에는 Scryve Pro가 올바르게 설정되지 않았습니다.",
      failed: "구매를 완료하지 못했습니다.",
      waitForBilling: "결제가 계정에 연결될 때까지 기다린 후 다시 시도하세요.",
      foilWebOnly: "Foil 구매는 웹에서만 가능합니다.",
      manageBeforeFoil: "Foil로 전환하기 전에 기존 구독을 관리하세요.",
      commercialWebOnly: "Vendor 및 Store 플랜은 웹에서만 이용할 수 있습니다.",
      alreadyVendor: "이미 Scryve Vendor 이용 권한이 있습니다.",
      alreadyStore: "이미 Scryve Store 이용 권한이 있습니다.",
      manageBeforeCommercial: "플랜을 변경하기 전에 기존 구독을 관리하세요.",
      productNotInStore: "현재 스토어에서는 {{productId}}을(를) 이용할 수 없습니다.",
      paywallFailed: "Scryve Pro 결제 화면에서 요청을 완료하지 못했습니다.",
      noManagementPage: "이 고객에게는 아직 이용할 수 있는 구독 관리 페이지가 없습니다.",
    },
  },
  foil: {
    pageTitle: "Scryve Foil Supporter",
    title: "Foil Supporter",
    price: "US${{amount}}/년",
    description:
      "Pro와 같은 기능입니다. Scryve를 선택적으로 후원할 수 있습니다. 해지할 때까지 매년 갱신됩니다.",
    signInPrompt: "Foil을 Scryve 계정에 연결하려면 로그인하세요.",
    alreadyPro: "이미 Pro를 이용 중입니다. 플랜을 전환하기 전에 기존 구독을 관리하세요.",
    manageSubscription: "구독 관리",
    openingCheckout: "결제 화면 여는 중…",
    choose: "Foil Supporter 선택",
    purchasesUnavailable: "이 빌드에서는 구매를 이용할 수 없습니다.",
  },
  vendor: {
    pageTitle: "Scryve Vendor & Store",
    title: "Vendor & Store",
    headline: "부스 판매자와 카드 매장을 위한 설계",
    description:
      "대부분의 부스 판매자와 소규모 카드 매장에는 Scryve Vendor만 있으면 됩니다. 추후 제공될 다중 직원 로그인이나 Square 및 Shopify POS 연동이 필요한 경우에만 Scryve Store로 업그레이드하세요.",
    vendorBadge: "대부분의 부스 및 소규모 매장에 최적",
    vendorTitle: "Scryve Vendor",
    vendorDescription:
      "부스 판매자나 소규모 카드 매장에 필요한 모든 기능을 POS 없이 하나의 계정으로 이용할 수 있습니다.",
    vendorBulletPro: "모바일과 웹에서 Scryve Pro의 모든 기능",
    vendorBulletSync: "최대 {{limit}}건의 컬렉션 기록을 위한 대용량 클라우드 동기화",
    vendorBulletWorkflow: "대량 스캔, 출고 목록 및 이벤트",
    vendorBulletExports: "간편한 CSV 내보내기 및 지원 예정인 계산대 요약 전달",
    vendorUnavailable:
      "Scryve Vendor 결제는 아직 열리지 않았습니다. 곧 다시 확인하거나 지원팀에 문의하세요.",
    storeBadge: "파운딩 스토어 · 다중 직원 및 POS",
    storeTitle: "Scryve Store",
    storeDescription:
      "추후 제공될 다중 직원 계정과 POS 연동을 원하는 매장이거나, Scryve가 하는 일이 정말 마음에 드는 경우에 적합합니다.",
    storeBulletVendor: "동기화된 기록 {{limit}}건을 포함한 Scryve Vendor의 모든 기능",
    storeBulletShape: "우선 출시 기능을 함께 정하는 파운딩 스토어 우선권",
    storeBulletMultiStaff: "출시 예정인 다중 직원 매장 계정 및 매장 역할",
    storeBulletPos: "출시 예정인 Square 및 Shopify 결제용 POS 연동과 이벤트 티켓 동기화",
    storeUnavailable:
      "Scryve Store 결제는 아직 열리지 않았습니다. 곧 다시 확인하거나 지원팀에 문의하세요.",
    monthlyPrice: "{{price}}/월",
    yearlyPrice: "{{price}}/년",
    monthlyRenews: "해지할 때까지 매월 갱신됩니다.",
    yearlyRenews: "해지할 때까지 매년 갱신됩니다.",
    chooseMonthly: "월간 플랜 선택",
    chooseYearly: "연간 플랜 선택",
    openingCheckout: "결제 화면 여는 중…",
    loadingPlans: "플랜 불러오는 중…",
    signInPrompt: "실시간 플랜 가격을 확인하고 Scryve 계정에 구독을 연결하려면 로그인하세요.",
    alreadyStore: "계정에 이미 활성화된 Scryve Store 이용 권한이 있습니다.",
    alreadyVendor:
      "계정에 이미 활성화된 Scryve Vendor 이용 권한이 있습니다. 플랜을 변경하려면 구독을 관리하세요.",
    alreadyPro:
      "이미 Scryve Pro 이용 권한이 있습니다. 플랜을 변경하기 전에 기존 구독을 관리하세요.",
    manageSubscription: "구독 관리",
    purchasesUnavailable: "이 빌드에서는 구매를 이용할 수 없습니다.",
  },
  legalDocument: {
    lastUpdated: "최종 업데이트: {{date}}",
  },
  updates: {
    downloading: "업데이트 다운로드 중…",
    downloadingProgress: "업데이트 다운로드 중 {{progress, percent}}",
    ready: "업데이트 준비됨",
    cancelReady: "닫기",
    restart: "다시 시작",
    whatsNew: "이번 업데이트 내용",
    dialogMessage:
      "다음에 Scryve를 열 때 적용됩니다. 지금 다시 시작해도, 나중에 해도 게임은 저장됩니다.",
    restartNow: "지금 다시 시작",
    later: "나중에",
    channelAfterRestart: "{{running}} (다시 시작 후 {{next}})",
    restarting: "Scryve를 다시 시작하는 중",
  },
  preview: {
    heading: "PR 미리보기",
    loading: "{{channel}} 불러오는 중…",
    busy: "다른 미리보기를 아직 불러오는 중입니다. 이 링크를 다시 여세요.",
    missing:
      "{{channel}}에는 이 빌드에서 실행할 수 있는 업데이트가 없습니다. 새 미리보기 빌드가 필요할 수 있습니다.",
  },
  launch: {
    starting: "Scryve 시작 중…",
    startingAccessibilityLabel: "Scryve 시작 중",
  },
  rootError: {
    title: "문제가 발생했습니다",
    message:
      "Scryve에서 예기치 않은 오류가 발생했습니다. 다시 시도하세요. 문제가 계속되면 앱을 다시 시작하세요.",
  },
} satisfies LocaleNamespace
