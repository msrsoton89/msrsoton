
const fs = require("fs");
const path = require("path");

const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;

if (!rawServiceAccount) {
  throw new Error("Firebase service account পাওয়া যায়নি।");
}

const serviceAccount = JSON.parse(rawServiceAccount);

initializeApp({
  credential: cert(serviceAccount)
});

const db = getFirestore();

const SITE_URL = "https://msrs.web.app";
const OUTPUT_DIR = path.join(process.cwd(), "public", "p");

// Firestore-এ নম্বর সংরক্ষণের কাউন্টার
const COUNTER_REF = db.collection("_system").doc("productShareNumber");

/* HTML Escape */
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

/* Google Drive Image URL */
function getImageUrl(raw) {
  const url = String(raw || "").trim();

  if (!url) return "";

  const match =
    url.match(/drive\.google\.com\/file\/d\/([^/]+)/) ||
    url.match(/[?&]id=([^&]+)/);

  if (match && match[1]) {
    return (
      "https://drive.google.com/thumbnail?id=" +
      encodeURIComponent(match[1]) +
      "&sz=w1200"
    );
  }

  return url;
}

/* Price */
function money(value) {
  return "৳" + Number(value || 0).toLocaleString("en-US");
}

/*
  প্রতিটি পণ্যের জন্য স্থায়ী নম্বর তৈরি করবে।
  আগে নম্বর থাকলে সেটি পরিবর্তন করবে না।
*/
async function assignShareNumbers(snapshot) {
  const usedNumbers = new Map();
  let highestNumber = 0;

  // আগে থেকে থাকা নম্বরগুলো যাচাই
  for (const doc of snapshot.docs) {
    const value = Number(doc.data().shareNumber);

    if (Number.isInteger(value) && value > 0) {
      if (usedNumbers.has(value)) {
        throw new Error(
          "একই shareNumber একাধিক পণ্যে পাওয়া গেছে: " + value
        );
      }

      usedNumbers.set(value, doc.id);
      highestNumber = Math.max(highestNumber, value);
    }
  }

  // কাউন্টারকে সর্বোচ্চ ব্যবহৃত নম্বরের সঙ্গে মিলিয়ে নেওয়া
  await db.runTransaction(async transaction => {
    const counterSnap = await transaction.get(COUNTER_REF);
    const current = Number(counterSnap.data()?.lastNumber || 0);

    transaction.set(
      COUNTER_REF,
      {
        lastNumber: Math.max(current, highestNumber),
        updatedAt: new Date()
      },
      { merge: true }
    );
  });

  // যেসব পণ্যের নম্বর নেই, শুধু সেগুলোকে নতুন নম্বর দেওয়া
  for (const doc of snapshot.docs) {
    const productRef = db.collection("products").doc(doc.id);

    await db.runTransaction(async transaction => {
      const [productSnap, counterSnap] = await Promise.all([
        transaction.get(productRef),
        transaction.get(COUNTER_REF)
      ]);

      if (!productSnap.exists) return;

      const existing = Number(productSnap.data().shareNumber);

      if (Number.isInteger(existing) && existing > 0) {
        return;
      }

      const lastNumber = Number(
        counterSnap.data()?.lastNumber || 0
      );

      const nextNumber = lastNumber + 1;

      transaction.set(
        COUNTER_REF,
        {
          lastNumber: nextNumber,
          updatedAt: new Date()
        },
        { merge: true }
      );

      transaction.update(productRef, {
        shareNumber: nextNumber
      });
    });
  }

  console.log("পণ্যের স্থায়ী নম্বর সংরক্ষণ সম্পন্ন।");
}

/* Product Page তৈরি */
async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const snapshot = await db.collection("products").get();

  // আগে সব পণ্যের স্থায়ী নম্বর নিশ্চিত করা
  await assignShareNumbers(snapshot);

  // নতুন নম্বরসহ পণ্যের তথ্য আবার নেওয়া
  const updatedSnapshot = await db.collection("products").get();

  let count = 0;

  for (const doc of updatedSnapshot.docs) {
    const product = {
      id: doc.id,
      ...doc.data()
    };

    if (product.active === false) continue;

    const shareNumber = Number(product.shareNumber);

    if (!Number.isInteger(shareNumber) || shareNumber < 1) {
      console.warn("নম্বর পাওয়া যায়নি:", product.id);
      continue;
    }

    const title = String(product.name || "MSRS পণ্য");
    const price = money(product.price);

    const description = String(
      product.description ||
      product.category ||
      "MSRS অনলাইন শপ"
    );

    const image = getImageUrl(product.image);

    // এখন URL-এ Firestore ID নয়, নম্বর থাকবে
    const url = SITE_URL + "/p/" + shareNumber + "/";

    const safeTitle = escapeHtml(title + " | MSRS");

    const safeDescription = escapeHtml(
      description + " — দাম " + price
    );

    const safeImage = escapeHtml(image);
    const safeUrl = escapeHtml(url);
    const safeName = escapeHtml(title);
    const safePrice = escapeHtml(price);

    // ফোল্ডারের নামও হবে নম্বর
    const folder = path.join(OUTPUT_DIR, String(shareNumber));

    fs.mkdirSync(folder, { recursive: true });

    const shareText = JSON.stringify(
      title + " — দাম " + price
    ).replace(/</g, "\\u003c");

    const html = `<!doctype html>
<html lang="bn">
<head>

<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">

<title>${safeTitle}</title>

<meta name="description" content="${safeDescription}">

<link rel="canonical" href="${safeUrl}">

<!-- Facebook / WhatsApp Preview -->
<meta property="og:type" content="product">
<meta property="og:site_name" content="MSRS">
<meta property="og:title" content="${safeTitle}">
<meta property="og:description" content="${safeDescription}">
<meta property="og:url" content="${safeUrl}">

<meta property="og:image" content="${safeImage}">
<meta property="og:image:secure_url" content="${safeImage}">
<meta property="og:image:alt" content="${safeName}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="1200">

<!-- Twitter Preview -->
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${safeTitle}">
<meta name="twitter:description" content="${safeDescription}">
<meta name="twitter:image" content="${safeImage}">

<!-- Product price -->
<meta property="product:price:amount"
content="${escapeHtml(Number(product.price || 0))}">

<meta property="product:price:currency" content="BDT">

<style>

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 20px;
  background: #f5f7fb;
  color: #172033;
  font-family: Arial, sans-serif;
}

main {
  max-width: 650px;
  margin: 25px auto;
  background: #fff;
  padding: 20px;
  border-radius: 16px;
}

img {
  display: block;
  width: 100%;
  max-height: 440px;
  object-fit: contain;
  background: #f0f2f6;
  border-radius: 12px;
}

h1 {
  font-size: 25px;
  margin: 18px 0 8px;
}

.price {
  font-size: 24px;
  font-weight: bold;
  color: #2455a4;
  margin: 12px 0;
}

p {
  line-height: 1.7;
  white-space: pre-wrap;
}

.actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 20px;
}

a, button {
  border: 0;
  border-radius: 10px;
  padding: 12px 18px;
  background: #2563eb;
  color: white;
  text-decoration: none;
  font-size: 16px;
  cursor: pointer;
}

.home {
  background: #101827;
}

</style>

</head>

<body>

<main>

${image ? `<img src="${safeImage}" alt="${safeName}">` : ""}

<h1>${safeName}</h1>

<div class="price">${safePrice}</div>

<p>${escapeHtml(description)}</p>

<div class="actions">

<button id="share">শেয়ার করুন</button>

<a class="home" href="${SITE_URL}/">
MSRS-এ ফিরে যান
</a>

</div>

</main>

<script>

// সাধারণ ভিজিটরকে সঠিক পণ্যের পেজে পাঠাবে
// Facebook / WhatsApp bot এই পেজের OG তথ্য পড়বে

const isBot =
/bot|crawler|spider|facebookexternalhit|whatsapp|preview|telegrambot/i
.test(navigator.userAgent);

if (!isBot) {
  location.replace(
    "${SITE_URL}/?product=${encodeURIComponent(product.id)}"
  );
}

document.getElementById("share").addEventListener("click", async () => {

  const data = {
    title: document.title,
    text: ${shareText},
    url: location.href
  };

  try {

    if (navigator.share) {

      await navigator.share(data);

    } else if (navigator.clipboard) {

      await navigator.clipboard.writeText(location.href);
      alert("পণ্যের লিংক কপি হয়েছে।");

    } else {

      prompt("লিংক কপি করুন:", location.href);

    }

  } catch (e) {

    if (e.name !== "AbortError") {
      alert("শেয়ার করা যায়নি। লিংক কপি করে পাঠান।");
    }

  }

});

</script>

</body>
</html>`;

    fs.writeFileSync(
      path.join(folder, "index.html"),
      html,
      "utf8"
    );

    count++;
  }

  console.log("Generated " + count + " numbered product pages.");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
