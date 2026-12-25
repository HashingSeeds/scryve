// why: `pnpm i18n:translate` overwrites this file. Fix wording in src/i18n/en or src/i18n/glossary.json.
import type { LocaleNamespace } from "../localeNamespace"

export default {
  paywall: {
    title: "Scryve Pro",
    perks: {
      decks: "덱 최대 {{proDecks}}개 동기화 (무료는 {{freeDecks}}개)",
      versions: "덱별 버전 {{proVersions}}개 보관 (무료는 {{freeVersions}}개)",
      compare: "덱 리스트를 나란히 비교",
      seatMark: "공유 게임에서 내 자리에 Pro 표시",
      appIcons: "Pro 전용 앱 아이콘",
    },
    save: "{{ product.relative_discount }} 할인",
    perMonth: "월 {{ product.price_per_month }}",
    billedAt: "결제 금액: {{ product.price_per_period_abbreviated }}",
    continue: "계속",
    restore: "구매 복원",
    terms: "이용약관",
    privacy: "개인정보 처리방침",
  },
  screenshots: {
    everyGame: "하나의 앱, 모든 게임",
    scan: "카드 스캔으로 시세 확인",
    binders: "내 카드 가치를 한눈에",
    deck: "덱에 부족한 카드 확인",
    onePhone: "모든 피해를 폰 한 대로",
    everyPhone: "또는 각자의 폰으로",
    events: "매장 이벤트 간편 운영",
    history: "모든 게임을 한곳에 저장",
    tenPlayers: "열 명까지 한 화면에",
  },
  listing: {
    appStoreName: "Scryve: 생명점 카운터 & 카드 스캐너",
    playTitle: "Scryve: 생명점 카운터 & 카드 스캐너",
    subtitle: "TCG 컬렉션 · 덱 · 시세 · 이벤트",
    shortDescription:
      "트레이딩 카드를 스캔해 시세를 확인하고, 생명점과 커맨더를 기록하며 덱과 이벤트를 관리합니다.",
    gameName: {
      mtg: "매직: 더 개더링",
      ygo: "유희왕",
      pokemon: "포켓몬 카드 게임",
      lorcana: "디즈니 로카나",
      fab: "플레시 앤드 블러드",
      riftbound: "리프트바운드",
    },
    description: {
      players:
        "최대 {{maxPlayers}}명까지 지원하는 생명점 카운터로, 커맨더(EDH)의 커맨더 피해와 포켓몬의 데미지 카운터도 사용할 수 있습니다.",
      play: "휴대폰 하나를 함께 쓰거나, 같은 Wi-Fi의 휴대폰끼리 연결해 생명점을 공유하거나, 로그인해서 어디서든 플레이하세요.",
      games: "{{games}} 지원.",
      decks: "덱을 저장하고 승률과 매치 기록을 확인하세요.",
      collection:
        "카메라로 매직, 포켓몬, 유희왕 카드를 스캔해 시세를 확인하세요. 컬렉션을 바인더별로 정리하고, 간편하게 가져오거나 내보낼 수 있습니다.",
      events:
        "휴대폰으로 스위스 라운드나 조 이벤트를 진행하세요. 인터넷이 없는 매장 Wi-Fi에서도 가능합니다. 플레이어는 각자 휴대폰으로 결과를 보고하고, 매장 TV에 대진, 타이머, 순위를 표시할 수 있습니다.",
      noAccount:
        "휴대폰 하나로 하는 게임과 Wi-Fi 게임에는 계정이 필요 없으며, 휴대폰 하나로 하는 게임은 오프라인에서도 작동합니다.",
      proHeading: "Scryve Pro",
      pro: "덱 {{freeDecks}}개 대신 최대 {{proDecks}}개를 동기화하고, 덱마다 최대 {{proVersions}}개 버전을 보관하세요. 버전별 승률을 비교해 변경 효과를 확인하고, 리스트를 나란히 비교할 수 있습니다. 또한 Pro는 공유 게임의 내 자리에 Pro 표시를 달아 주고 Pro 앱 아이콘을 사용할 수 있게 합니다.",
      appleBilling_other:
        "Scryve Pro는 자동 갱신 구독입니다. 구매를 확인하면 Apple 계정으로 결제됩니다. 현재 구독 기간이 끝나기 최소 {{count}}시간 전에 해지하지 않으면 구독이 자동으로 갱신됩니다. Apple 계정 설정에서 구독을 관리하거나 해지하세요.",
      googleBilling:
        "Scryve Pro는 Google Play 계정으로 결제되는 자동 갱신 구독입니다. 해지하기 전까지 자동으로 갱신됩니다. Google Play 구독에서 언제든 관리하거나 해지하세요.",
      eula: "이용약관(EULA): {{url}}",
      terms: "서비스 약관: {{url}}",
      privacy: "개인정보 처리방침: {{url}}",
    },
    whatsNew:
      "Scryve 사상 최대 규모의 업데이트입니다.\n\n• 카메라로 매직, 포켓몬, 유희왕 카드를 스캔하면서 가격을 바로 확인하세요.\n• 바인더에 카드를 정리해 컬렉션을 관리하고, 각 덱에 부족한 카드를 확인하며, 리스트를 가져오거나 내보낼 수 있습니다.\n• 카드 교환을 계산하고 덱에 필요한 카드 목록을 공유하세요.\n• 새로운 시작 화면을 통해 플레이, 카드 판매 또는 매장 운영에 맞게 Scryve를 설정할 수 있습니다.\n• 새 기기에서 로그인해 덱과 게임을 그대로 불러오세요.",
  },
} satisfies LocaleNamespace
