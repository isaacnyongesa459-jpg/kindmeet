/*
 * KindMeet static site content.
 *
 * Member, wallet, plan, coin-package and notification data all come from the
 * KindMeet API (see assets/js/app.js and assets/js/premium.js). This file only
 * holds editorial copy that is the same for every visitor.
 */

const premiumFeatures = [
  { icon: 'zap', title: 'Profile Boost', text: 'Get shown to more people in your area for a limited time, when boosts are enabled for your plan.' },
  { icon: 'heart', title: 'See Who Liked You', text: 'Premium members can open the Likes page to see who liked their profile and like them back.' },
  { icon: 'infinity', title: 'Unlimited Swipes', text: 'Free accounts get 30 swipes a day. Premium removes the daily swipe limit.' },
  { icon: 'star', title: 'Super Likes', text: 'Premium members stand out with a Super Like that lets someone know they are sure.' },
  { icon: 'sliders', title: 'Advanced Filters', text: 'Filter members by interests, location and age in Browse.' },
  { icon: 'shield', title: 'Safety Tools', text: 'Account security controls from the Security Centre, plus a safety team you can email.' },
];

const howItWorksSteps = [
  { step: '01', title: 'Create your profile', text: 'Add a photo, a short bio and the things you genuinely care about. It takes about two minutes.' },
  { step: '02', title: 'Say what you want', text: 'Choose your intention — something casual, serious or still figuring it out — so you meet people on the same page.' },
  { step: '03', title: 'Discover & connect', text: 'Browse real member profiles, like the ones that feel right, and chat when it is mutual.' },
  { step: '04', title: 'Meet in the real world', text: 'Pick a safe public place for a first date and tell a friend where you are going.' },
];

const coreValues = [
  { icon: 'handshake', title: 'Kindness first', text: 'Every feature is designed to make people feel respected, not judged.' },
  { icon: 'shield', title: 'Privacy by default', text: 'You decide what is visible, who can find you and how you are contacted.' },
  { icon: 'sparkles', title: 'Real intentions', text: 'Members share what they are looking for, so nobody wastes time.' },
  { icon: 'users', title: 'Made for everyone', text: 'An inclusive space for adults of every background, identity and ability.' },
];

const faqs = [
  { q: 'Do I need an account to explore KindMeet?', a: 'You can read about KindMeet, membership plans and safety without an account. Member profiles, likes, matches and messages are private, so those need a free account.' },
  { q: 'Is KindMeet free to use?', a: 'Yes. You can create a free profile, discover members and match without paying. Paid plans and coin packages are optional and are priced on the Membership and Wallet pages.' },
  { q: 'How does KindMeet keep me safe?', a: 'Keep personal details private until you trust someone, meet in a public place for a first date, and email Kindmeet.love@gmail.com if someone makes you uncomfortable. You can block or report any member from their profile, a match or a conversation; blocking stops likes, matches and messages in both directions.' },
  { q: 'How do payments work?', a: 'Plans and coins can be paid from your USD wallet or directly with PayPal. Wallet deposits are available through PayPal and, when configured on the server, M-Pesa and PesaPal. KindMeet confirms every payment on the server after the provider completes — never from the browser alone. If a payment method is not configured yet, it is shown as unavailable and nothing is charged.' },
  { q: 'Can I cancel my subscription?', a: 'Yes. Cancel from the Membership page; your plan stays active until the end of the current billing period.' },
  { q: 'How do I delete my account?', a: 'Go to the Security Centre and choose Delete account. Deletion is permanent.' },
  { q: 'Is there an age requirement?', a: 'Yes. KindMeet is strictly for adults aged 18 and over. We verify date of birth during registration.' },
  { q: 'Can I install KindMeet on my phone?', a: 'Yes. KindMeet is a Progressive Web App — use “Install app” in the navigation bar, or your browser’s “Add to Home Screen” option.' },
];
