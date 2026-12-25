// why: `pnpm i18n:translate` overwrites this file. Fix wording in src/i18n/en or src/i18n/glossary.json.
import type { LocaleNamespace } from "../localeNamespace"

export default {
  paywall: {
    title: "Scryve Pro",
    perks: {
      decks: "Synchronisez jusqu’à {{proDecks}} decks (gratuit : {{freeDecks}})",
      versions: "Conservez {{proVersions}} versions de chaque deck (gratuit : {{freeVersions}})",
      compare: "Comparez vos listes côte à côte",
      seatMark: "Un badge Pro sur votre place dans les parties partagées",
      appIcons: "Icônes d’app Pro",
    },
    save: "Économisez {{ product.relative_discount }}",
    perMonth: "Seulement {{ product.price_per_month }}/mois",
    billedAt: "Facturé {{ product.price_per_period_abbreviated }}.",
    continue: "Continuer",
    restore: "Restaurer les achats",
    terms: "Conditions",
    privacy: "Confidentialité",
  },
  screenshots: {
    everyGame: "Une appli, tous les jeux",
    scan: "Scannez une carte, voyez son prix",
    binders: "Voyez ce que valent vos cartes",
    deck: "Voyez ce qu’il manque au deck",
    onePhone: "Tout suivre sur un téléphone",
    everyPhone: "Ou sur chaque téléphone",
    events: "Gérez vos événements en boutique",
    history: "Chaque partie enregistrée",
    tenPlayers: "De la place pour dix joueurs",
  },
  listing: {
    appStoreName: "Scryve : vie et scanner JCC",
    playTitle: "Scryve : vie et scanner JCC",
    subtitle: "Collection, decks et tournois",
    shortDescription:
      "Scannez vos cartes (prix), suivez points de vie, Commander, decks et événements.",
    gameName: {
      mtg: "Magic : l’Assemblée",
      ygo: "Yu-Gi-Oh!",
      pokemon: "JCC Pokémon",
      lorcana: "Disney Lorcana",
      fab: "Flesh and Blood",
      riftbound: "Riftbound",
    },
    description: {
      players:
        "Un compteur de points de vie pour jusqu’à {{maxPlayers}} joueurs, avec blessures de commandant pour Commander (EDH) et marqueurs de dégâts pour Pokémon.",
      play: "Partagez un seul téléphone, connectez des téléphones sur le même Wi-Fi pour partager les points de vie, ou connectez-vous pour jouer de n’importe où.",
      games: "Compatible avec {{games}}.",
      decks: "Enregistrez vos decks et suivez vos taux de victoire et vos résultats de match.",
      collection:
        "Scannez vos cartes Magic, Pokémon et Yu-Gi-Oh! avec votre caméra, consultez les prix, rangez votre collection dans des classeurs et importez-la ou exportez-la.",
      events:
        "Organisez des événements en rondes suisses ou en tables depuis votre téléphone, même avec le Wi-Fi du magasin sans internet. Les joueurs déclarent leurs résultats depuis leur téléphone, et une télé du magasin peut afficher les appariements, le chrono et le classement.",
      noAccount:
        "Aucun compte requis pour les parties sur un seul téléphone ou en Wi-Fi, et les parties sur un seul téléphone fonctionnent hors ligne.",
      proHeading: "Scryve Pro",
      pro: "Synchronisez jusqu’à {{proDecks}} decks au lieu de {{freeDecks}}, et conservez jusqu’à {{proVersions}} versions de chaque deck. Comparez les taux de victoire par version pour voir l’effet de vos changements, et comparez des listes côte à côte. Pro place aussi un badge Pro sur votre place dans les parties partagées et débloque des icônes d’app Pro.",
      appleBilling_one:
        "Scryve Pro est un abonnement à renouvellement automatique. Le paiement est débité sur votre compte Apple à la confirmation de l’achat. L’abonnement se renouvelle automatiquement, sauf résiliation au moins {{count}} heure avant la fin de la période en cours. Gérez-le ou résiliez-le dans les réglages de votre compte Apple.",
      appleBilling_many:
        "Scryve Pro est un abonnement à renouvellement automatique. Le paiement est débité sur votre compte Apple à la confirmation de l’achat. L’abonnement se renouvelle automatiquement, sauf résiliation au moins {{count}} d’heures avant la fin de la période en cours. Gérez-le ou résiliez-le dans les réglages de votre compte Apple.",
      appleBilling_other:
        "Scryve Pro est un abonnement à renouvellement automatique. Le paiement est débité sur votre compte Apple à la confirmation de l’achat. L’abonnement se renouvelle automatiquement, sauf résiliation au moins {{count}} heures avant la fin de la période en cours. Gérez-le ou résiliez-le dans les réglages de votre compte Apple.",
      googleBilling:
        "Scryve Pro est un abonnement à renouvellement automatique débité sur votre compte Google Play. Il se renouvelle automatiquement jusqu’à résiliation. Gérez-le ou résiliez-le à tout moment dans vos abonnements Google Play.",
      eula: "Conditions d’utilisation (CLUF) : {{url}}",
      terms: "Conditions de service : {{url}}",
      privacy: "Politique de confidentialité : {{url}}",
    },
    whatsNew:
      "La plus grande mise à jour de Scryve.\n\n• Scannez vos cartes Magic, Pokémon et Yu-Gi-Oh! avec la caméra, prix en direct.\n• Gérez votre collection : triez vos cartes dans des classeurs, voyez ce qui manque par deck et importez ou exportez des listes.\n• Préparez vos échanges et partagez les cartes à sortir pour vos decks.\n• Un nouvel accueil adapte Scryve pour jouer, vendre des cartes ou gérer une boutique.\n• Connectez-vous sur un nouvel appareil pour retrouver vos decks et parties.",
  },
} satisfies LocaleNamespace
