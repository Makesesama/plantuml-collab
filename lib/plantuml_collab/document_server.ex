defmodule PlantumlCollab.DocumentServer do
  @moduledoc """
  GenServer that manages a single collaborative PlantUML document.
  Each document has its own Yjs CRDT document for conflict-free collaborative editing.
  """
  use GenServer
  require Logger

  @idle_timeout :timer.hours(1)

  defstruct [:doc_id, :yjs_doc, :created_at, :last_accessed]

  # Client API

  @doc """
  Starts a document server for the given document ID.
  """
  def start_link(doc_id) do
    GenServer.start_link(__MODULE__, doc_id, name: via_tuple(doc_id))
  end

  @doc """
  Gets or starts a document server for the given document ID.
  """
  def get_or_create(doc_id) do
    case GenServer.whereis(via_tuple(doc_id)) do
      nil ->
        case DynamicSupervisor.start_child(
               PlantumlCollab.DocumentSupervisor,
               {__MODULE__, doc_id}
             ) do
          {:ok, pid} -> {:ok, pid}
          {:error, {:already_started, pid}} -> {:ok, pid}
          error -> error
        end

      pid ->
        {:ok, pid}
    end
  end

  @doc """
  Apply a Yjs update to the document.
  """
  def apply_update(doc_id, update) do
    GenServer.call(via_tuple(doc_id), {:apply_update, update})
  end

  @doc """
  Get the current state vector of the document.
  """
  def get_state_vector(doc_id) do
    GenServer.call(via_tuple(doc_id), :get_state_vector)
  end

  @doc """
  Get the current document state as an update.
  """
  def get_document_state(doc_id) do
    GenServer.call(via_tuple(doc_id), :get_document_state)
  end

  @doc """
  Get document info (metadata).
  """
  def get_info(doc_id) do
    GenServer.call(via_tuple(doc_id), :get_info)
  end

  # Server Callbacks

  @impl true
  def init(doc_id) do
    Logger.info("Starting document server for doc_id: #{doc_id}")

    # Create a new Yjs document
    yjs_doc = Yex.Doc.new()

    state = %__MODULE__{
      doc_id: doc_id,
      yjs_doc: yjs_doc,
      created_at: DateTime.utc_now(),
      last_accessed: DateTime.utc_now()
    }

    {:ok, state, @idle_timeout}
  end

  @impl true
  def handle_call({:apply_update, update}, _from, state) do
    case Yex.apply_update(state.yjs_doc, update) do
      :ok ->
        # Broadcast to all connected clients via PubSub
        Phoenix.PubSub.broadcast(
          PlantumlCollab.PubSub,
          "document:#{state.doc_id}",
          {:document_update, update}
        )

        {:reply, :ok, %{state | last_accessed: DateTime.utc_now()}, @idle_timeout}

      {:error, reason} = error ->
        Logger.error("Failed to apply update: #{inspect(reason)}")
        {:reply, error, state, @idle_timeout}
    end
  end

  @impl true
  def handle_call(:get_state_vector, _from, state) do
    {:ok, state_vector} = Yex.encode_state_vector(state.yjs_doc)
    {:reply, {:ok, state_vector}, %{state | last_accessed: DateTime.utc_now()}, @idle_timeout}
  end

  @impl true
  def handle_call(:get_document_state, _from, state) do
    # Encode the entire document state
    {:ok, doc_state} = Yex.encode_state_as_update(state.yjs_doc)
    {:reply, {:ok, doc_state}, %{state | last_accessed: DateTime.utc_now()}, @idle_timeout}
  end

  @impl true
  def handle_call(:get_info, _from, state) do
    info = %{
      doc_id: state.doc_id,
      created_at: state.created_at,
      last_accessed: state.last_accessed
    }

    {:reply, {:ok, info}, %{state | last_accessed: DateTime.utc_now()}, @idle_timeout}
  end

  @impl true
  def handle_info(:timeout, state) do
    Logger.info("Document server #{state.doc_id} timing out due to inactivity")
    {:stop, :normal, state}
  end

  @impl true
  def terminate(reason, state) do
    Logger.info("Document server #{state.doc_id} terminating: #{inspect(reason)}")
    :ok
  end

  # Private Functions

  defp via_tuple(doc_id) do
    {:via, Registry, {PlantumlCollab.DocumentRegistry, doc_id}}
  end
end
