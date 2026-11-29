
const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

const cors = require("cors")({
  origin: true
});

exports.createOrder = onRequest((req, res) => {
  cors(req, res, async () => {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    try {
      const { customerName, phone, address, items } = req.body;

      if (!customerName || !phone || !address ||
          !Array.isArray(items) || !items.length) {
        return res.status(400).json({ error: "তথ্য অসম্পূর্ণ" });
      }

      const cleanPhone = String(phone).replace(/\s/g, "");

      if (!/^\+?8801[3-9]\d{8}$/.test(cleanPhone)) {
        return res.status(400).json({ error: "মোবাইল নম্বর সঠিক নয়" });
      }

      const total = items.reduce((sum, item) => {
        const price = Number(item.price);
        const qty = Number(item.quantity);

        if (!Number.isFinite(price) || !Number.isInteger(qty) ||
            price < 0 || qty < 1) {
          throw new Error("Invalid item");
        }

        return sum + price * qty;
      }, 0);

      const orderRef = await db.runTransaction(async tx => {
        const counterRef = db.doc("counters/orders");
        const counter = await tx.get(counterRef);
        const next = (counter.exists ? counter.data().value : 100000) + 1;

        const ref = db.collection("orders").doc(String(next));

        tx.set(counterRef, { value: next }, { merge: true });

        tx.set(ref, {
          customerName: String(customerName).slice(0, 100),
          phone: cleanPhone,
          address: String(address).slice(0, 500),
          items: items.map(i => ({
            productId: String(i.productId),
            name: String(i.name).slice(0, 150),
            price: Number(i.price),
            quantity: Number(i.quantity)
          })),
          total,
          status: "নতুন",
          createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        return ref;
      });

      res.json({
        success: true,
        orderId: orderRef.id
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "অর্ডার জমা দেওয়া যায়নি" });
    }
  });
});

exports.lookupOrder = onRequest((req, res) => {
  cors(req, res, async () => {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    try {
      const { orderId, phone } = req.body;

      let results = [];

      if (orderId) {
        if (!/^\d{6,12}$/.test(String(orderId))) {
          return res.status(400).json({ error: "অর্ডার আইডি সঠিক নয়" });
        }

        const snap = await db.collection("orders")
          .doc(String(orderId)).get();

        if (snap.exists) results.push(snap);

      } else if (phone) {
        const cleanPhone = String(phone).replace(/\s/g, "");

        if (!/^\+?8801[3-9]\d{8}$/.test(cleanPhone)) {
          return res.status(400).json({ error: "নম্বর সঠিক নয়" });
        }

        const snap = await db.collection("orders")
          .where("phone", "==", cleanPhone)
          .limit(10).get();

        results = snap.docs;

      } else {
        return res.status(400).json({ error: "আইডি অথবা নম্বর দিন" });
      }

      res.json({
        success: true,
        orders: results.map(d => {
          const o = d.data();
          return {
            orderId: d.id,
            status: o.status || "নতুন",
            total: o.total,
            createdAt: o.createdAt?.toDate()?.toISOString() || null,
            items: (o.items || []).map(i => ({
              name: i.name,
              quantity: i.quantity
            }))
          };
        })
      });

    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "অর্ডার খোঁজা যায়নি" });
    }
  });
});
