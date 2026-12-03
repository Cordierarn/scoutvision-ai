/* Généré par brand/scripts/build.ts depuis tokens/tessera.tokens.json. Ne pas modifier à la main. */

/** Thèmes de l'application ; le thème papier ne s'applique qu'à un sous-arbre (.ts-theme-paper). */
export const APP_THEMES = ["dark","light"] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export const DEFAULT_THEME: AppTheme = 'dark';
/** Clé de la préférence de thème : réglage de l'appareil, hors des espaces de compte (services/userStorage). */
export const THEME_STORAGE_KEY = 'tessera.theme';
/** Fond de page par thème, pour <meta name="theme-color">. */
export const THEME_CANVAS: Record<AppTheme, string> = {"dark":"#121416","light":"#F4F2ED"};
/** Bornes des paliers de percentile (faible, en dessous, moyenne, au-dessus, élite), identiques à theme/percentile.ts. */
export const PERCENTILE_BOUNDS = [[0, 10], [11, 30], [31, 69], [70, 89], [90, 100]] as const;
/** Valeurs concrètes du thème des graphiques, pour ce qui ne lit pas le CSS (canvas 2D, exports). */
export const CHART_VALUES = {
  "dark": {
    "surface": "#1B1E21",
    "canvas": "#121416",
    "grid": "#33383D",
    "axis": "#474D53",
    "text": "#BDB8AE",
    "textStrong": "#F0EDE6",
    "textMuted": "#958F86",
    "percentile": [
      "#F39DB2",
      "#A64F47",
      "#7A7D7F",
      "#3A7BB2",
      "#84B4D9"
    ],
    "missing": "#6F757B",
    "series": [
      "#7DB8E8",
      "#C3A6F0",
      "#E3CF78",
      "#6FC6A4"
    ],
    "context": "#5A6066",
    "sequential": [
      "#1D2935",
      "#22394F",
      "#2A4C6B",
      "#376389",
      "#4C7FA9",
      "#6E9FC8",
      "#A2C6E6"
    ],
    "heat": [
      {
        "fill": "#1D2935",
        "ink": "#FFFFFF"
      },
      {
        "fill": "#22394F",
        "ink": "#FFFFFF"
      },
      {
        "fill": "#2A4C6B",
        "ink": "#FFFFFF"
      },
      {
        "fill": "#376389",
        "ink": "#FFFFFF"
      },
      {
        "fill": "#6E9FC8",
        "ink": "#121416"
      },
      {
        "fill": "#A2C6E6",
        "ink": "#121416"
      }
    ],
    "intervalAlpha": 0.22,
    "selection": "#C58A64",
    "positive": "#5CB88E",
    "negative": "#E5736B",
    "neutral": "#A3A9AE",
    "warning": "#E2B04A"
  },
  "light": {
    "surface": "#FFFFFF",
    "canvas": "#F4F2ED",
    "grid": "#D9D3C8",
    "axis": "#B9B2A6",
    "text": "#45494D",
    "textStrong": "#121416",
    "textMuted": "#62666A",
    "percentile": [
      "#8D1337",
      "#CE6A5C",
      "#87898B",
      "#427FAC",
      "#096495"
    ],
    "missing": "#878075",
    "series": [
      "#2C6AA3",
      "#7A55B5",
      "#9C8400",
      "#2F8A64"
    ],
    "context": "#A3A8AD",
    "sequential": [
      "#EEF3F8",
      "#D3E1EE",
      "#AFC8DF",
      "#82A8CB",
      "#5584B2",
      "#2F6497",
      "#1A426B"
    ],
    "heat": [
      {
        "fill": "#EEF3F8",
        "ink": "#121416"
      },
      {
        "fill": "#D3E1EE",
        "ink": "#121416"
      },
      {
        "fill": "#AFC8DF",
        "ink": "#121416"
      },
      {
        "fill": "#82A8CB",
        "ink": "#121416"
      },
      {
        "fill": "#2F6497",
        "ink": "#FFFFFF"
      },
      {
        "fill": "#1A426B",
        "ink": "#FFFFFF"
      }
    ],
    "intervalAlpha": 0.18,
    "selection": "#9A5730",
    "positive": "#1F7049",
    "negative": "#AC3C35",
    "neutral": "#5F656B",
    "warning": "#845900"
  },
  "paper": {
    "surface": "#FAF8F3",
    "canvas": "#F0EDE6",
    "grid": "#D3CCBF",
    "axis": "#B3AB9D",
    "text": "#3F4347",
    "textStrong": "#121416",
    "textMuted": "#5C5F60",
    "percentile": [
      "#8D1337",
      "#CE6A5C",
      "#87898B",
      "#427FAC",
      "#096495"
    ],
    "missing": "#857E72",
    "series": [
      "#2C6AA3",
      "#7A55B5",
      "#9C8400",
      "#2F8A64"
    ],
    "context": "#A3A8AD",
    "sequential": [
      "#EEF3F8",
      "#D3E1EE",
      "#AFC8DF",
      "#82A8CB",
      "#5584B2",
      "#2F6497",
      "#1A426B"
    ],
    "heat": [
      {
        "fill": "#EEF3F8",
        "ink": "#121416"
      },
      {
        "fill": "#D3E1EE",
        "ink": "#121416"
      },
      {
        "fill": "#AFC8DF",
        "ink": "#121416"
      },
      {
        "fill": "#82A8CB",
        "ink": "#121416"
      },
      {
        "fill": "#2F6497",
        "ink": "#FFFFFF"
      },
      {
        "fill": "#1A426B",
        "ink": "#FFFFFF"
      }
    ],
    "intervalAlpha": 0.18,
    "selection": "#9A5730",
    "positive": "#1F7049",
    "negative": "#AC3C35",
    "neutral": "#5F656B",
    "warning": "#845900"
  }
} as const;
