const contact = import.meta.env.VITE_CONTACT || '[contact email]'
const pages = {
  Privacy: [
    ['What we collect', 'Your email, name, date of birth, gender, your photos and bio, what you are looking for and your interests (if you add them), a selfie used to check your profile, who you want to see (women, men or both) and the age range, your likes, matches, messages, reports and blocks, and, if you turn it on, your approximate location (to about 1 km). If you become a creator, your posts, cover photo, price and earnings; if you subscribe or tip, who you paid and how much. If you turn on alerts, we keep the address your browser gives us for sending them; alerts say who matched or messaged you, never what they wrote.'],
    ['Why', 'To confirm you are a real person who matches your photos and looks 18 or older, to show your profile to other verified members, and to keep people safe.'],
    ['Who sees it', 'Other verified members see your name, age, photos, bio, area, what you are looking for and your interests. If you pause your profile, only your matches see it. If location is on, they also see roughly how many kilometres away you are, never your position. You can turn it off in Profile. Your selfie is seen only by you and our admins, and is deleted once we have checked it. Your date of birth is private. If you report someone, or someone reports you, our admins can read the chat between the two of you. Your choice of who to see is used only for matching and is not shown on your profile, though people who are shown your profile can infer that you want to see their gender. Making that choice is your consent to us storing it. We do not sell your data.'],
    ['Where it is kept', 'With our hosting provider, Cloudflare, which may store it outside Nigeria.'],
    ['How long', 'Until you delete your account. You can do that in Profile, or email us and we will do it within 30 days. Your profile, documents and messages are removed. Chats you unmatch are hidden but kept until one of you deletes your account, so they can be checked if there is a report. Reports other people made about you may be kept for safety.'],
    ['Your rights', 'Under the Nigeria Data Protection Act 2023 you can ask to see, correct or delete your data, withdraw consent, or complain to the Nigeria Data Protection Commission.'],
  ],
  Terms: [
    ['Who can join', 'You must be 18 or older, use your own identity and keep one account.'],
    ['How to behave', 'No harassment, threats, scams, asking strangers for money, selling sexual services, or posting photos of other people without permission.'],
    ['Safety', 'We check selfies against photos by hand, but a check is not a guarantee about anyone, including their age or name. Meet in public places and tell someone you trust. In an emergency call 112.'],
    ['Creators', 'Verified members can open a creator page and post photos or text, free or for subscribers. 2lovee is not a porn site: posts and paid messages must not show full nudity or sexual acts. Nothing may show anyone under 18, post only photos you took or have the right to post, do not sell outside the app, and no hate or harassment. Members can report a post, and we can take posts down or suspend creators who break this. Creators pay a monthly listing fee and 2lovee keeps a share of each subscription, tip, unlocked post and paid message; the rest is paid out to the creator through Paystack. Subscriptions last 30 days and do not renew by themselves.'],
    ['Concierge', 'Members can post tasks, like bookings, errands, deliveries and event help, and verified concierges approved by 2lovee can accept them. Concierge is for assistance only: no paid companionship, dates, private meetups or sexual services. You pay the agreed budget through 2lovee and 2lovee keeps a service fee from the concierge\'s payout. Meet in public places. Members can report a task, and we can take tasks down or suspend accounts that break this.'],
    ['Removal', 'We can suspend or remove accounts that break these rules.'],
    ['This is an early release', 'Features may change or fail. Concierge, creators and payments are not open to everyone yet.'],
  ],
}
export default function Legal({ name, back }) {
  return <main><button onClick={back}>Back</button><h1 style={{ marginTop: 16 }}>{name === 'Terms' ? 'Terms of use' : 'Privacy policy'}</h1>
    {pages[name].map(([h, t]) => <div key={h}><h2>{h}</h2><p>{t}</p></div>)}<p className="soft">Contact: {contact}</p></main>
}
