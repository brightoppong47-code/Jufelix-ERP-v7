"use strict";
const { onRequest } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const { makeService, ShopError } = require("./order-service");
initializeApp();
const service = makeService(getFirestore(), () => FieldValue.serverTimestamp());
const origin = "https://brightoppong47-code.github.io";
exports.jufelixShop = onRequest(
  {
    region: "us-central1",
    cors: [origin],
    maxInstances: 3,
    memory: "256MiB",
    timeoutSeconds: 30,
  },
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      if (req.method !== "POST")
        return res.status(405).json({ error: "Use POST." });
      if (req.get("origin") && req.get("origin") !== origin)
        throw new ShopError(403, "This store address is not enabled.");
      if (!req.is("application/json") || (req.rawBody?.length || 0) > 20000)
        throw new ShopError(400, "Invalid request.");
      const body = req.body || {};
      let result;
      if (body.action === "submit")
        result = await service.submit(body, req.ip || req.socket.remoteAddress);
      else {
        const token = /^Bearer (.+)$/.exec(req.get("authorization") || "")?.[1];
        if (!token)
          throw new ShopError(401, "Sign in to your administrator account.");
        let uid;
        try {
          uid = (await getAuth().verifyIdToken(token, true)).uid;
        } catch {
          throw new ShopError(401, "Your session expired. Sign in again.");
        }
        if (body.action === "list") result = await service.list(uid, body);
        else if (body.action === "update")
          result = await service.update(uid, body);
        else throw new ShopError(400, "Unknown action.");
      }
      return res.json(result);
    } catch (error) {
      if (!(error instanceof ShopError))
        console.error("Shop request failed", {
          code: error.code || "internal",
        });
      return res
        .status(error.status || 500)
        .json({
          error:
            error instanceof ShopError
              ? error.message
              : "Could not complete the request. Please retry with the same order.",
        });
    }
  },
);
