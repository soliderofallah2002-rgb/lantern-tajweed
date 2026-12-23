# Setting up the site

It takes about 20 minutes, and everything used here is on the free plans.

**If the site is for another teacher, the easiest way is to do all of this in their GitHub and Google accounts from the start.** Then there is nothing to hand over later. If you would rather build it in your own accounts first, that works too: see "Handing it over" below.

## 1. Firebase (logins, results and recordings)

1. Go to https://console.firebase.google.com and create a project. Google Analytics can stay off.
2. **Authentication**: press Get started, choose **Email/Password**, switch on the first option and save.
3. **Firestore Database**: press Create database. Choose a location near you (London is `europe-west2`; it can't be changed later) and **production mode**.
4. In Firestore, open **Rules**. Delete what is there, paste in everything from `firestore.rules`, and press **Publish**.
5. Open **Project settings** (the gear), go to **Your apps**, and press the web icon `</>`. Give it any name. Firebase shows a block of details.
6. Open `firebase-config.js` in a text editor and copy those details between the quotation marks. Save it.

You don't need Firebase Storage or a payment card. Recordings are kept inside Firestore.

## 2. GitHub (the website)

1. Create a new **public** repository, for example `tajweed-practice`.
2. Press **Add file, Upload files**, and drag in everything from this folder, including the `audio`, `fonts`, `img` and `vendor` folders. Commit.
3. Go to **Settings, Pages**. Under Branch choose `main` and `/ (root)`, then Save.
4. After a few minutes the site is at `https://USERNAME.github.io/tajweed-practice/`.

## 3. First sign-in: do this straight away

Open the site. The first person to fill in the setup page becomes the owner, and then that page closes for good. So complete it before sharing the link.

The site then opens **Super admin**, which only you can see. There:

1. **Make your classes.**
2. **Add your teachers** and tap their names under each class. A teacher sees only the classes they are given. Tap **Make super admin** if you want someone to see everything, as you do. Only the owner can choose super admins.

Then go to **Classes**, choose a class, add its students and print their logins. Teachers can add students to their own classes too.

## How teachers use it

1. **My class:** release a lesson. Students see only the lessons released to their class.
2. Open a released lesson to see who has submitted it and who hasn't.
3. Press **Mark**, listen, and choose Pass or Record again with the ready-made comments for that rule.

4. **Deadlines:** set one when you release a lesson, or change it later. It ends at midnight that day. Late work is still accepted, and marked Late.

5. **Earlier rules:** each example also colours the rules from earlier lessons. Switch this off or on for the class on the lesson's page. Students can switch it for themselves while they practise, and you can switch it for your own view while marking or teaching from **Lessons**.
6. **Comments on earlier rules:** while marking, the buttons above the comments show the earlier rules in that example. Tap one for its own ready-made comments.

Students see the percentage of their class who have sent the whole lesson, and the class average once 3 students have been marked. They never see names or anyone else's marks.

## Handing it over to another teacher

Do these three things. Logins, results and recordings all stay exactly as they are.

1. **Inside the site:** Super admin, Add a teacher. Once they have signed in, press **Make owner** next to their name, then **Remove me**.
2. **Firebase:** Project settings, Users and permissions, Add member. Enter their Google email and choose **Owner**. They must accept the emailed invitation. When they have, they can remove you.
3. **GitHub:** in the repository, Settings, General, scroll to the Danger Zone, **Transfer ownership**. They must accept the email within one day. The site's address changes to `https://THEIR-USERNAME.github.io/...`, and the old address does not forward, so give students the new one. They should check that Settings, Pages is still switched on, and remove you as a collaborator if they wish.

### Or move to a completely new Firebase project

Use this if they want their own project instead of yours.

1. In the old site: Super admin, **Download a backup**.
2. They follow steps 1 to 3 above with their own accounts.
3. In the new, empty site: Super admin, **Restore a backup**.

Everything comes across except passwords. Every student gets a new one, which you can print.

## Good to know

- **Updating the site:** if a new version comes with a changed `firestore.rules`, publish it again in Firebase under Firestore, Rules. Without it, new features are refused.
- **Forgotten student password:** Classes, choose the student, **Make a new password**. The old one stops working at once.
- **Teacher password:** "I forgot my password" on the sign-in page sends an email.
- **Children's voices are personal data.** Tell parents that recordings are kept and who hears them. Deleting a student deletes all of their recordings. Keep backup files private.
- **After deleting a student or making a new password,** an unused login stays in Firebase under Authentication. It can't open anything. You can delete it there.
- **Free limits:** Firestore holds 1 GB. Super admin, **Delete passed recordings** frees space.
