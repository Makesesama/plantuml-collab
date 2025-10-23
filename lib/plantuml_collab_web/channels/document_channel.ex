defmodule PlantumlCollabWeb.DocumentChannel do
  @moduledoc """
  Phoenix Channel for real-time collaborative editing of PlantUML diagrams.
  Uses Yjs CRDT for conflict-free synchronization via y_ex.
  """
  use PlantumlCollabWeb, :channel
  require Logger

  alias Yex.Sync.SharedDoc
  alias PlantumlCollabWeb.Presence

  intercept ["presence_diff"]

  @impl true
  def join("document:" <> doc_id, params, socket) do
    Logger.info("Client joining document #{doc_id}")

    case start_shared_doc(doc_id) do
      {:ok, doc_pid} ->
        Process.monitor(doc_pid)
        SharedDoc.observe(doc_pid)

        client_id = Map.get(params, "client_id", generate_client_id())
        username = Map.get(params, "username", "Anonymous")

        socket =
          socket
          |> assign(:doc_id, doc_id)
          |> assign(:doc_pid, doc_pid)
          |> assign(:client_id, client_id)
          |> assign(:username, username)

        send(self(), :after_join)

        {:ok, socket}

      {:error, reason} ->
        Logger.error("Failed to join document: #{inspect(reason)}")
        {:error, %{reason: "Failed to join document"}}
    end
  end

  @impl true
  def handle_out("presence_diff", payload, socket) do
    push(socket, "presence_diff", payload)
    {:noreply, socket}
  end

  @impl true
  def handle_in("yjs_sync", {:binary, chunk}, socket) do
    SharedDoc.start_sync(socket.assigns.doc_pid, chunk)
    {:noreply, socket}
  end

  @impl true
  def handle_in("yjs", {:binary, chunk}, socket) do
    SharedDoc.send_yjs_message(socket.assigns.doc_pid, chunk)
    {:noreply, socket}
  end

  @impl true
  def handle_in("request_presence", _payload, socket) do
    push(socket, "presence_state", Presence.list(socket))
    {:noreply, socket}
  end

  @impl true
  def handle_info(:after_join, socket) do
    {:ok, _} =
      Presence.track(socket, socket.assigns.client_id, %{
        username: socket.assigns.username,
        online_at: System.system_time(:second)
      })

    # Wait a moment for presence to sync, then send state
    Process.send_after(self(), :send_presence_state, 50)
    {:noreply, socket}
  end

  @impl true
  def handle_info(:send_presence_state, socket) do
    push(socket, "presence_state", Presence.list(socket))
    {:noreply, socket}
  end

  @impl true
  def handle_info({:yjs, message, _proc}, socket) do
    push(socket, "yjs", {:binary, message})
    {:noreply, socket}
  end

  @impl true
  def handle_info({:DOWN, _ref, :process, _pid, _reason}, socket) do
    {:stop, {:error, "remote process crash"}, socket}
  end

  defp start_shared_doc(doc_id) do
    case :global.whereis_name({__MODULE__, doc_id}) do
      :undefined ->
        SharedDoc.start(
          [doc_name: doc_id],
          name: {:global, {__MODULE__, doc_id}}
        )

      pid ->
        {:ok, pid}
    end
    |> case do
      {:ok, pid} ->
        {:ok, pid}

      {:error, {:already_started, pid}} ->
        {:ok, pid}

      {:error, reason} ->
        Logger.error("""
        Failed to start shared doc.
        Doc ID: #{inspect(doc_id)}
        Reason: #{inspect(reason)}
        """)

        {:error, %{reason: "failed to start shared doc"}}
    end
  end

  defp generate_client_id do
    :crypto.strong_rand_bytes(8) |> Base.encode16(case: :lower)
  end
end
