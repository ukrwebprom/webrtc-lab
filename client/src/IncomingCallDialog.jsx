import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import SvgIcon from '@mui/material/SvgIcon';

export function IncomingCallDialog({ peer, onAccept, onDecline }) {
  return <Dialog open onClose={() => {}} aria-labelledby="incoming-call-title"
    aria-describedby="incoming-caller" sx={{ zIndex: (theme) => theme.zIndex.modal + 200 }}
    slotProps={{ paper: { sx: { width: 300, maxWidth: 'calc(100% - 32px)', m: 2, borderRadius: 4, bgcolor: '#f4f4f4' } } }}>
    <DialogTitle id="incoming-call-title" sx={{ textAlign: 'center', fontSize: 14, color: 'text.secondary', pt: 3, pb: 1 }}>Incoming call</DialogTitle>
    <DialogContent sx={{ display: 'flex', alignItems: 'center', flexDirection: 'column', gap: 2, pb: 3 }}>
      <Avatar src={peer.avatarUrl || undefined} alt={peer.name} slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
        sx={{ width: 76, height: 76, bgcolor: '#607f8d', color: '#fff' }}>
        <SvgIcon sx={{ fontSize: 36 }}><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-2a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm-8 11h2v-2a6 6 0 0 1 12 0v2h2v-2a8 8 0 0 0-16 0v2z" /></SvgIcon>
      </Avatar>
      <Box id="incoming-caller" sx={{ fontSize: 18, fontWeight: 600, textAlign: 'center', overflowWrap: 'anywhere', maxWidth: '100%' }}>{peer.name}</Box>
      <Box sx={{ color: 'text.secondary', fontSize: 14 }}>{peer.type === 'guest' ? `Guest · ${peer.connectId}` : 'Voice call'}</Box>
      <Box sx={{ display: 'flex', gap: 4 }}>
        <Box sx={{ textAlign: 'center' }}>
          <IconButton aria-label="Decline" onClick={onDecline} sx={{ width: 56, height: 56, bgcolor: '#dc292e', color: '#fff', '&:hover': { bgcolor: '#ba2025' } }}>
            <SvgIcon><path d="M12 9c-3.6 0-7.1 1.4-9.8 4a1 1 0 0 0 0 1.4l2.5 2.5a1 1 0 0 0 1.4 0l1.8-1.8v-3a13 13 0 0 1 8.2 0v3l1.8 1.8a1 1 0 0 0 1.4 0l2.5-2.5a1 1 0 0 0 0-1.4A14 14 0 0 0 12 9z" /></SvgIcon>
          </IconButton>
          <Box aria-hidden="true" sx={{ mt: 1, color: 'text.secondary', fontSize: 13 }}>Decline</Box>
        </Box>
        <Box sx={{ textAlign: 'center' }}>
          <IconButton aria-label="Accept" onClick={onAccept} sx={{ width: 56, height: 56, bgcolor: '#2e7d32', color: '#fff', '&:hover': { bgcolor: '#236127' } }}>
            <SvgIcon><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z" /></SvgIcon>
          </IconButton>
          <Box aria-hidden="true" sx={{ mt: 1, color: 'text.secondary', fontSize: 13 }}>Accept</Box>
        </Box>
      </Box>
    </DialogContent>
  </Dialog>;
}
