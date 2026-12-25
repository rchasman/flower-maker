import { Drawer } from "../ui/Drawer.tsx";
import { Chat } from "./Chat.tsx";
import { ConnectedUsers } from "./ConnectedUsers.tsx";
import "./chat.css";

interface ChatPanelProps {
  onClose: () => void;
  draft: string;
  onDraftChange: (value: string) => void;
}

export function ChatPanel({ onClose, draft, onDraftChange }: ChatPanelProps) {
  return (
    <Drawer title="Garden chat" onClose={onClose} flushBody>
      <ConnectedUsers />
      <Chat draft={draft} onDraftChange={onDraftChange} />
    </Drawer>
  );
}
