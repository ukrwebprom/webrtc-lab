import { createTheme } from '@mui/material/styles';

const primary = { main: '#79CDD0', dark: '#11676B', light: '#E2F5F6', contrastText: '#172D36' };

export const theme = createTheme({
  palette: { primary },
  components: {
    MuiButton: {
      styleOverrides: {
        root: {
          '&.MuiButton-colorPrimary:not(.Mui-disabled)': {
            '&.MuiButton-contained': {
              backgroundColor: primary.main, color: primary.contrastText,
              '&:hover': { backgroundColor: '#68C2C5' },
              '&:active': { backgroundColor: '#54B5B9' },
            },
            '&:not(.MuiButton-contained)': {
              color: primary.dark,
              '&:hover': { backgroundColor: primary.light },
              '&:active': { backgroundColor: '#C5EBED' },
            },
            '&.Mui-focusVisible': { outline: '2px solid ' + primary.dark, outlineOffset: 2 },
          },
        },
      },
    },
    MuiLink: { styleOverrides: { root: {
      color: primary.dark, '&:hover': { color: '#0C565A' }, '&:active': { color: '#09484B' },
    } } },
    MuiInputLabel: { styleOverrides: { root: {
      '&.Mui-focused:not(.Mui-error)': { color: primary.dark },
    } } },
    MuiOutlinedInput: { styleOverrides: { root: {
      '&:not(.Mui-error):not(.Mui-disabled)': {
        '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: primary.main },
        '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: primary.dark },
      },
    } } },
    MuiIconButton: { styleOverrides: { root: {
      '&.MuiIconButton-colorPrimary:not(.Mui-disabled)': { color: primary.dark },
    } } },
  },
});
