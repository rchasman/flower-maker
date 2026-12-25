import { useSession } from "../session/SessionProvider.tsx";
import { useUsers } from "../spacetime/hooks.ts";
import { buildColorMap, colorForIdentity } from "./Chat.tsx";
import "./chat.css";

export function ConnectedUsers() {
  const { conn } = useSession();
  const users = useUsers(conn);
  const online = users.filter(user => user.online);
  const colors = buildColorMap(online);

  return (
    <section className="garden-presence">
      <p className="garden-presence__count">
        {online.length ? (
          <>
            <span className="dot-online" aria-hidden="true" />
            {online.length} {online.length === 1 ? "gardener" : "gardeners"}{" "}
            here now
          </>
        ) : (
          "No one else here yet"
        )}
      </p>
      {online.length > 0 && (
        <ul className="garden-presence__names">
          {online.map(user => {
            const id = String(user.identity);
            return (
              <li
                key={id}
                className={`nick nick--${colorForIdentity(colors, id)}`}
              >
                {user.name ?? id.slice(0, 8)}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
