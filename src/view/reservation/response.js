const controller={};


// HTTP representation helpers live here so controllers do not shape response payloads.
controller.envelope = (data) => ({ data });
controller.collection = (result) => result;

export default controller;
