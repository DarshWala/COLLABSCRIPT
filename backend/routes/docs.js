import { Router} from "express"
import Doc from "../models/Doc.js"
import Operation from "../models/Operation.js"
import mongoose from "mongoose"

const router = Router()

const validateTitle = (title) => {
  if (typeof title !== "string") return null;
  const trimmedTitle = title.trim();
  return trimmedTitle.length >= 1 && trimmedTitle.length <= 100
    ? trimmedTitle
    : null;
};

router.param("id", (req, res, next, id) => {
  if (!mongoose.isObjectIdOrHexString(id)) {
    return res.status(400).json({ error: "Invalid id" });
  }
  next();
});

router.post("/" , async (req , res) => {
  const title = validateTitle(req.body?.title);
  if (title === null) {
    return res.status(400).json({ error: "Title must be 1 to 100 characters" });
  }
  const existingDoc = await Doc.findOne({ title });
  if (existingDoc) {
    return res.status(409).json({ error: "A document with this name already exists" });
  }
  const d = await Doc.create({ title });
  res.status(201).json(d)
});

router.get("/" , async (req , res) => {
  const docs = await Doc.find().sort({updatedAt : -1});
  res.json(docs)
});

router.get("/:id" , async (req , res) => {
  const d = await Doc.findById(req.params.id)
  if(!d) return res.status(404).json({ error: "Not found" })
  res.json(d)

})

router.patch("/:id", async (req, res) => {
  const title = validateTitle(req.body?.title);
  if (title === null) {
    return res.status(400).json({ error: "Title must be 1 to 100 characters" });
  }
  const doc = await Doc.findByIdAndUpdate(
    req.params.id,
    { title },
    { returnDocument: "after" }
  );
  if (!doc) return res.status(404).json({ error: "Not found" });
  res.json(doc);
});

router.delete("/:id", async (req, res) => {
  const result = await Doc.deleteOne({ _id: req.params.id });
  if (result.deletedCount === 0) return res.status(404).json({ error: "Not found" });

  await Operation.deleteMany({ documentId: req.params.id });
  res.json({ ok: true });
});

export default router