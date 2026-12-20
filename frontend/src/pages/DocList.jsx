import React from "react";
import { listDocs } from "../api.js";

export default function DocList() {
  const [docs, setDocs] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(null);

  React.useEffect(() => {
    async function loadDocs() {
      try {
        const fetchedDocs = await listDocs();
        console.log("Documents:", fetchedDocs);
        setDocs(fetchedDocs);
      } catch (error) {
        console.error("Could not load documents:", error);
        setError({ message: error.message || "Could not load docs" });
      } finally {
        setLoading(false);
      }
    }

    loadDocs();
  }, []);

  const fetchedDocsDisplay = docs.map((doc) => (
    <p key={doc._id}>{doc.title}</p>
  ));

  return (
    <>
      <p>Doclist page</p>
      {loading && <p>Document Loading</p>}
      {error && <p>{error.message}</p>}
      
      { (docs.length == 0 && !error) ? <p>No documents yet</p> : fetchedDocsDisplay}
    </>
  );
}
