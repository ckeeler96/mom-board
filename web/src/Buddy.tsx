import { type ReactNode, useEffect, useRef, useState } from "react";
import { custom, type Outfit } from "./custom";
import { petals } from "./petals";
import { HolidayHat, holidayWrap } from "./Holiday";
import { useHoliday } from "./theme";
import { say } from "./toast";

/* The buddy's places on the board. Who it is comes from custom.tsx, and without one these show nothing. */

/** Drawn for a viewBox of "0 0 112 112" with the head at 50, 36 and about 54 wide. */
const outfits: Record<Outfit, ReactNode> = {
  shades: <path className="dark" d="M29 30h42v3h-2c0 8-3 11-8.5 11s-8-3-8.5-9h-4c-.5 6-3 9-8.5 9S31 41 31 33h-2Z" />,
  glasses: <><circle className="rim" cx="39" cy="36" r="8.5" /><circle className="rim" cx="61" cy="36" r="8.5" /><path className="rim" d="M47.5 35q2.5-2 5 0" /></>,
  spa: (
    <>
      <path className="towel" d="M25 27C24 8 34-4 50-5c16 1 26 13 25 32-15-9-35-9-50 0Z" /><path className="towel" d="M44 0c8 3 14 9 15 17-8-3-14-9-15-17Z" />
      <circle className="cucumber" cx="39" cy="36" r="7.5" /><circle className="cucumber" cx="61" cy="36" r="7.5" />
      <path className="seeds" d="M39 31v2M39 39v2M34 36h2M42 36h2M61 31v2M61 39v2M56 36h2M64 36h2" />
    </>
  ),
  cross: <path className="gold" d="M48.4 68h3.2v4.6h4.4v3.2h-4.4v9.2h-3.2v-9.2H44v-3.2h4.4Z" />,
  scarf: <><path className="ribbon" d="M57 62l12 3-2 24-10-2Z" /><path className="ribbon" d="M27 53c12 9 34 9 46 0 3 5 2 9-2 11-12 6-30 6-42 0-4-2-5-6-2-11Z" /></>,
  chef: <><path className="hat" d="M35 17c-9-3-9-17 2-18 3-11 23-11 26 0 11 1 11 15 2 18Z" /><path className="hat" d="M35 14h30v7q-15-4-30 0Z" /></>,
};
/** These come with something on the head already, or are best left alone. */
const NO_HAT: (Outfit | undefined)[] = ["chef", "spa", "cross"];

type Pose = "sitting" | "asleep" | "peeking";

function Drawn({ pose = "sitting", happy = false, outfit }: { pose?: Pose; happy?: boolean; outfit?: Outfit }) {
  const holiday = useHoliday();
  if (!custom.buddy) return null;
  const wearing = (
    <>
      {holiday && pose === "sitting" && !outfit && holidayWrap(holiday)}
      {pose === "sitting" && outfit && outfits[outfit]}
      {holiday && !NO_HAT.includes(outfit) && <HolidayHat holiday={holiday} />}
    </>
  );
  return <span className={`buddy buddy-${pose}`} aria-hidden>{custom.buddy.art({ pose, happy, outfit, wearing })}</span>;
}

/** Stuck in the grass when it rains or snows. */
const Umbrella = () => (
  <svg className="umbrella" viewBox="0 0 120 120" aria-hidden>
    <path className="pole" d="M60 12v96q0 8 8 8t8-7" />
    <path className="canopy" d="M4 58C8 24 34 10 60 10s52 14 56 48q-9-9-18.5 0-9.5-9-18.5 0Q69 49 60 58q-9-9-19 0-9-9-18.5 0Q13 49 4 58Z" />
    <path className="panels" d="M41 58C41 34 50 18 60 10c10 8 19 24 19 48" />
  </svg>
);

/** Likes being tapped, on any page. */
function Pet({ className = "", children }: { className?: string; children: (happy: boolean) => ReactNode }) {
  const [happy, setHappy] = useState(false);
  const pets = useRef(0);
  useEffect(() => {
    if (!happy) return;
    const timer = setTimeout(() => setHappy(false), 2500);
    return () => clearTimeout(timer);
  }, [happy]);
  if (!custom.buddy) return null;
  const { name, sayings } = custom.buddy;
  return (
    <button
      type="button" className={`pet ${className}${happy ? " happy" : ""}`} aria-label={`Say hi to ${name}`} title={name}
      onClick={(e) => {
        petals(e.currentTarget);
        if (sayings.length) say(sayings[pets.current++ % sayings.length]);
        setHappy(true);
      }}
    >
      {children(happy)}
    </button>
  );
}

/** Out by day and asleep at night. */
export const Buddy = (props: { night?: boolean; umbrella?: boolean; outfit?: Outfit; className?: string }) => (
  <Pet className={props.className}>
    {(happy) => (
      <>
        {props.umbrella && <Umbrella />}
        <Drawn pose={props.night && !happy ? "asleep" : "sitting"} happy={happy} outfit={props.outfit} />
      </>
    )}
  </Pet>
);

const WoodenCross = () => (
  <svg className="wooden-cross" viewBox="0 0 84 112" aria-hidden>
    <path className="wood" d="M37 6h12v24h23v12H49v64H37V42H14V30h23Z" />
    <path className="grain" d="M41 12v13M45 48v22M41 62v30M20 35h12M54 37h12" />
    <path className="mound" d="M4 110C14 97 30 93 43 93s29 4 38 17Z" />
    <path className="stem" d="M22 104V90M64 104V88M32 104v-9" />
    <path className="tone-1" d="M17 82l3 3 2-4 2 4 3-3c1 6-1 10-5 10s-6-4-5-10Z" />
    <path className="tone-3" d="M59 80l3 3 2-4 2 4 3-3c1 6-1 10-5 10s-6-4-5-10Z" />
    <path className="tone-2" d="M28 88l2.5 2.5 1.5-3 1.5 3 2.5-2.5c1 5-1 8-4 8s-5-3-4-8Z" />
  </svg>
);

/** For the Bible: a wooden cross with a few tulips at its foot, and the buddy beside it. */
export const BuddyAtCross = () => custom.buddy
  ? <Pet className="at-cross">{(happy) => <><WoodenCross /><Drawn happy={happy} outfit="cross" /></>}</Pet>
  : <span className="lone-cross"><WoodenCross /></span>;

/** Looks over the top edge of a card. */
export const BuddyPeeking = () => <Drawn pose="peeking" />;
/** The same, but likes being tapped. */
export const BuddyOverEdge = () => <Pet className="over-edge">{(happy) => <Drawn pose="peeking" happy={happy} />}</Pet>;
